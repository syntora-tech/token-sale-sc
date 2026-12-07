// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import "@openzeppelin/contracts/security/Pausable.sol";
import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/security/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/**
 * @title TokenSaleLedger
 * @author Syntora
 * @notice Manages a two-tier token sale system (Private/Whitelist and Public) with concurrent tier support
 * @dev This contract implements a secure token sale mechanism with:
 *      - Two-tier system: PrivateSale (whitelist + coupons) and PublicSale
 *      - All tiers can be active simultaneously based on their individual time windows and caps
 *      - Merkle proof verification for whitelist and coupon eligibility
 *      - Support for both native token (ETH/AVAX) and ERC20 token payments
 *      - Purchase limits per user and per tier
 *      - Admin controls for configuration and emergency functions
 *      - Reentrancy protection and pausable functionality
 */
contract TokenSaleLedger is AccessControl, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice Role identifier for admin functions
    bytes32 public constant ADMIN_ROLE = keccak256("ADMIN_ROLE");
    
    /// @notice Role identifier for price management functions (can update prices even after freeze)
    bytes32 public constant PRICE_MANAGER_ROLE = keccak256("PRICE_MANAGER_ROLE");
    
    /// @notice Role identifier for cross-chain synchronization functions
    bytes32 public constant SYNC_ROLE = keccak256("SYNC_ROLE");

    /// @notice Standard number of decimals for ERC20 tokens and native tokens (ETH/AVAX)
    uint8 public constant STANDARD_DECIMALS = 18;
    
    /// @notice Precision factor for calculations (10^18)
    uint256 public constant PRECISION = 1e18;

    /**
     * @notice Enum representing the different sale tiers
     * @dev PrivateSale: Requires whitelist, supports coupons
     *      PublicSale: Open to everyone
     *      Closed: Sale has ended
     */
    enum SaleTier { PrivateSale, PublicSale, Closed }

    /**
     * @notice Configuration structure for each sale tier
     * @param startTime Unix timestamp when the tier becomes active
     * @param endTime Unix timestamp when the tier closes
     * @param allocationCap Maximum tokens that can be sold in this tier
     * @param soldAmount Current amount of tokens sold in this tier (tracked automatically)
     * @param purchaseLimit Maximum tokens a single user can purchase in this tier (coupon claims do not count towards this limit)
     */
    struct TierConfig {
        uint256 startTime;
        uint256 endTime;
        uint256 allocationCap;
        uint256 soldAmount;
        uint256 purchaseLimit;
    }

    /**
     * @notice Purchase option configuration for a payment token in a tier
     * @param defaultPrice Price per token (in payment token)
     * @param couponPrice DEPRECATED - Not used. Coupon allocations are now free (price = 0).
     *                    Kept for backward compatibility and storage layout.
     *                    Coupon allocations are claimed via claimCoupon() or buyPrivateWithCoupon().
     *                    Additional tokens purchased after coupon claim use defaultPrice.
     * @param isEnabled Whether this payment token is enabled for this tier
     */
    struct PurchaseOption {
        uint256 defaultPrice;
        uint256 couponPrice; // DEPRECATED: Not used - coupons are free allocations
        bool isEnabled; 
    }

    /// @notice Current active sale tier (deprecated - kept for backward compatibility)
    /// @dev Tiers are now determined by their individual time windows and caps, not by currentTier
    SaleTier public currentTier;
    
    /// @notice Merkle root for whitelist verification
    bytes32 public merkleRootWhitelist;
    
    /// @notice Merkle root for coupon verification
    bytes32 public merkleRootCoupon;
    
    /// @notice Payment token options for each tier (tier => paymentToken => PurchaseOption)
    mapping(SaleTier => mapping(address => PurchaseOption)) public tierPurchaseOptions;
    
    /// @notice Tracks if a user has already redeemed their coupon for a tier
    mapping(address => mapping(SaleTier => bool)) public isCouponRedeemed;
    
    /// @notice Tracks the amount of coupon tokens claimed by each user per tier
    mapping(address => mapping(SaleTier => uint256)) public couponAmountClaimed;
    
    /// @notice Tracks total tokens purchased by each user per tier
    mapping(address => mapping(SaleTier => uint256)) public userPurchases;
    
    /// @notice Configuration for each sale tier
    mapping(SaleTier => TierConfig) public tierConfigs;
    
    /// @notice List of buyers for each tier (for pagination queries)
    mapping(SaleTier => address[]) private tierBuyers; 
    
    /// @notice Tracks if a user has made a purchase in a tier (for efficient buyer list management)
    mapping(SaleTier => mapping(address => bool)) private hasBoughtInTier; 

    /// @notice Address that receives all payment proceeds
    address public treasury;
    
    /// @notice Global hard cap - maximum total tokens that can be sold across all tiers
    uint256 public totalHardCap; 
    
    /// @notice Total tokens sold across all tiers
    uint256 public totalSold;    
    
    /// @notice Whether configuration is frozen (prevents further changes after setup)
    bool public isFrozen;

    /**
     * @notice Emitted when tokens are purchased in a sale tier
     * @param user Address that purchased the tokens
     * @param amount Amount of sale tokens purchased
     * @param token Payment token address (address(0) for native token)
     * @param price Price per token that was paid
     * @param tier Sale tier in which the purchase occurred
     */
    event TokensPurchased(address indexed user, uint256 amount, address indexed token, uint256 price, SaleTier tier);
    
    /**
     * @notice Emitted when tokens are purchased with a coupon discount
     * @param user Address that purchased the tokens
     * @param amount Amount of sale tokens purchased
     * @param token Payment token address (address(0) for native token)
     * @param price Price per token that was paid (coupon price)
     * @param tier Sale tier in which the purchase occurred
     */
    event TokensPurchasedWithCoupon(address indexed user, uint256 amount, address indexed token, uint256 price, SaleTier tier);
    
    /**
     * @notice Emitted when the sale tier changes (automatic or manual)
     * @param tier New active tier
     */
    event TierChanged(SaleTier tier);

    /**
     * @notice Emitted when token prices are updated by a price manager
     * @param token Payment token address (address(0) for native token)
     * @param defaultPrice New default price per sale token
     * @param couponPrice DEPRECATED - Not used. Kept for backward compatibility.
     * @param tier Sale tier for which prices were updated
     */
    event TokenPricesUpdated(address indexed token, uint256 defaultPrice, uint256 couponPrice, SaleTier tier);

    /**
     * @notice Emitted when a purchase is synchronized from another chain
     * @param user Address that made the purchase on another chain
     * @param amount Amount of tokens purchased
     * @param tier Sale tier in which the purchase occurred
     */
    event PurchaseSynced(address indexed user, uint256 amount, SaleTier tier);

    /**
     * @notice Emitted when a coupon redemption is synchronized from another chain
     * @param user Address that redeemed the coupon on another chain
     * @param amount Amount of coupon tokens claimed
     * @param tier Sale tier in which the coupon was redeemed
     */
    event CouponRedemptionSynced(address indexed user, uint256 amount, SaleTier tier);
    
    /**
     * @notice Emitted when a user claims their free coupon allocation
     * @param user Address that claimed the coupon
     * @param amount Amount of tokens claimed (free allocation)
     * @param tier Sale tier in which the coupon was claimed
     */
    event CouponClaimed(address indexed user, uint256 amount, SaleTier tier);

    /**
     * @notice Restricts function access to admin role holders
     * @dev Uses OpenZeppelin AccessControl for role management
     */
    modifier onlyAdmin() {
        require(hasRole(ADMIN_ROLE, msg.sender), "Not admin");
        _;
    }

    /**
     * @notice Ensures caller has price manager role or admin role
     * @dev Price managers and admins can update prices even after configuration is frozen
     */
    modifier onlyPriceManager() {
        require(
            hasRole(PRICE_MANAGER_ROLE, msg.sender) || hasRole(ADMIN_ROLE, msg.sender),
            "Not price manager or admin"
        );
        _;
    }

    /**
     * @notice Ensures caller has sync manager role or admin role
     * @dev Sync managers and admins can synchronize purchases and coupon redemptions from other chains
     */
    modifier onlySyncManager() {
        require(
            hasRole(SYNC_ROLE, msg.sender) || hasRole(ADMIN_ROLE, msg.sender),
            "Not sync manager or admin"
        );
        _;
    }

    /**
     * @notice Ensures configuration is not frozen before allowing changes
     * @dev Prevents configuration changes after freezeConfig() is called
     */
    modifier whenNotFrozen() {
        require(!isFrozen, "Config frozen");
        _;
    }

    /**
     * @notice Initializes the token sale contract
     * @dev Sets up treasury, hard cap, and grants admin roles to deployer
     * @param _treasury Address that will receive all payment proceeds
     * @param _hardCap Maximum total tokens that can be sold
     * @param _syncManager Address that will have SYNC_ROLE for cross-chain synchronization
     */
    constructor(address _treasury, uint256 _hardCap, address _syncManager) {
        require(_treasury != address(0), "Treasury cannot be zero address");
        require(_hardCap > 0, "Hard cap must be > 0");
        require(_syncManager != address(0), "Sync manager cannot be zero address");
        treasury = _treasury;
        totalHardCap = _hardCap;
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
        _grantRole(ADMIN_ROLE, msg.sender);
        _grantRole(PRICE_MANAGER_ROLE, msg.sender);
        _grantRole(SYNC_ROLE, _syncManager);
    }

    /**
     * @notice Retrieves a paginated list of buyers and their purchase amounts for a tier
     * @dev Useful for off-chain analytics and frontend display
     * @param tier The sale tier to query
     * @param offset Starting index for pagination (0-based)
     * @param limit Maximum number of results to return
     * @return users Array of buyer addresses
     * @return amounts Array of purchase amounts corresponding to each user
     */
    function getTierPurchases(SaleTier tier, uint256 offset, uint256 limit) public view returns (address[] memory users, uint256[] memory amounts) {
        uint256 tierBuyerCount = tierBuyers[tier].length;
        if (offset >= tierBuyerCount) return (new address[](0), new uint256[](0));
        
        uint256 end = offset + limit;
        if (end > tierBuyerCount) end = tierBuyerCount;
        uint256 size = end - offset;

        address[] memory _users = new address[](size);
        uint256[] memory _amounts = new uint256[](size);

        for (uint256 i = 0; i < size; i++) {
            address user = tierBuyers[tier][offset + i];
            _users[i] = user;
            _amounts[i] = userPurchases[user][tier];
        }
        return (_users, _amounts);
    }

    /**
     * @notice Gets the decimals of a payment token
     * @dev Returns STANDARD_DECIMALS for native token (ETH/AVAX), or calls decimals() on ERC20 token
     * @param token Payment token address (address(0) for native token)
     * @return Number of decimals for the token
     */
    function getTokenDecimals(address token) public view returns (uint8) {
        if (token == address(0)) {
            return STANDARD_DECIMALS; // Native tokens (ETH/AVAX) use STANDARD_DECIMALS
        }
        try IERC20Metadata(token).decimals() returns (uint8 decimals) {
            return decimals;
        } catch {
            // Fallback to STANDARD_DECIMALS if token doesn't implement decimals()
            return STANDARD_DECIMALS;
        }
    }

    /**
     * @notice Calculates the total cost for purchasing tokens, rounding up
     * @dev Uses ceiling division to ensure full payment coverage
     *      All values are in final decimal format (amount and price in STANDARD_DECIMALS)
     *      Formula: (amount * price + (PRECISION - 1)) / PRECISION
     *      Result is in STANDARD_DECIMALS, then converted to payment token decimals
     * @param amount Amount of sale tokens to purchase (with STANDARD_DECIMALS - final value)
     * @param price Price per token in payment token (with STANDARD_DECIMALS - final value)
     * @param token Payment token address (address(0) for native token)
     * @return Total cost in payment token (rounded up, with token decimals)
     */
    function calculateCostCeil(uint256 amount, uint256 price, address token) public view returns (uint256) {
        require(price > 0, "Price must be > 0");
        // Calculate cost in STANDARD_DECIMALS: (amount * price) / PRECISION
        uint256 cost18 = (amount * price + (PRECISION - 1)) / PRECISION;
        
        // Convert from STANDARD_DECIMALS to payment token decimals
        uint8 tokenDecimals = getTokenDecimals(token);
        if (tokenDecimals == STANDARD_DECIMALS) {
            return cost18;
        } else if (tokenDecimals < STANDARD_DECIMALS) {
            // Convert from STANDARD_DECIMALS to lower decimals (e.g., STANDARD_DECIMALS -> 6: divide by 10^12)
            uint256 conversionFactor = 10 ** (STANDARD_DECIMALS - tokenDecimals);
            return cost18 / conversionFactor;
        } else {
            // Convert from STANDARD_DECIMALS to higher decimals (unlikely but handle it)
            uint256 conversionFactor = 10 ** (tokenDecimals - STANDARD_DECIMALS);
            return cost18 * conversionFactor;
        }
    }

    /**
     * @notice Calculates the amount of tokens that can be purchased with a given payment amount
     * @dev Uses floor division to ensure we don't exceed the payment amount
     *      All values are in final decimal format (paymentAmount in token decimals, price in STANDARD_DECIMALS)
     *      Formula: tokens = (paymentAmount * PRECISION) / price
     *      First converts paymentAmount to STANDARD_DECIMALS, then calculates tokens
     * @param paymentAmount Amount of payment token to spend (with token decimals - final value)
     * @param price Price per token in payment token (with STANDARD_DECIMALS - final value)
     * @param token Payment token address (address(0) for native token)
     * @return Amount of sale tokens that can be purchased (with STANDARD_DECIMALS)
     */
    function calculateTokensFromPayment(uint256 paymentAmount, uint256 price, address token) public view returns (uint256) {
        require(price > 0, "Price must be > 0");
        uint8 tokenDecimals = getTokenDecimals(token);
        
        // Convert paymentAmount from token decimals to STANDARD_DECIMALS for calculation
        uint256 paymentAmount18;
        if (tokenDecimals == STANDARD_DECIMALS) {
            paymentAmount18 = paymentAmount;
        } else if (tokenDecimals < STANDARD_DECIMALS) {
            // Convert from lower decimals to STANDARD_DECIMALS (e.g., USDC 6 -> 18: multiply by 10^12)
            uint256 conversionFactor = 10 ** (STANDARD_DECIMALS - tokenDecimals);
            paymentAmount18 = paymentAmount * conversionFactor;
        } else {
            // Convert from higher decimals to STANDARD_DECIMALS (unlikely but handle it)
            uint256 conversionFactor = 10 ** (tokenDecimals - STANDARD_DECIMALS);
            paymentAmount18 = paymentAmount / conversionFactor;
        }
        
        // Calculate tokens: (paymentAmount in STANDARD_DECIMALS * PRECISION) / price
        // Both paymentAmount18 and price are in STANDARD_DECIMALS, so result is in STANDARD_DECIMALS
        return (paymentAmount18 * PRECISION) / price;
    }

    /**
     * @notice Checks if a tier is currently active (within time window and not capped)
     * @dev A tier is active if:
     *      - Current time is within the tier's time window (startTime <= now <= endTime)
     *      - The tier hasn't reached its allocation cap
     * @param tier The tier to check
     * @return True if the tier is active and accepting purchases
     */
    function isTierActive(SaleTier tier) public view returns (bool) {
        TierConfig storage config = tierConfigs[tier];
        return block.timestamp >= config.startTime && 
                block.timestamp <= config.endTime && 
                config.soldAmount < config.allocationCap;
    }

    /**
     * @notice Configures a sale tier with timing, caps, and limits
     * @dev Can only be called before freezeConfig(). Preserves existing soldAmount.
     * @param tier The tier to configure (0 = PrivateSale, 1 = PublicSale)
     * @param startTime Unix timestamp when tier becomes active
     * @param endTime Unix timestamp when tier closes
     * @param allocationCap Maximum tokens that can be sold in this tier
     * @param purchaseLimit Maximum tokens a single user can purchase in this tier (coupon claims do not count towards this limit)
     */
    function configureTier(SaleTier tier, uint256 startTime, uint256 endTime, uint256 allocationCap, uint256 purchaseLimit) public onlyAdmin whenNotFrozen {
        require(endTime > startTime, "End time must be after start time");
        require(allocationCap > 0, "Allocation cap must be > 0");
        require(purchaseLimit > 0, "Purchase limit must be > 0");
        tierConfigs[tier] = TierConfig(startTime, endTime, allocationCap, tierConfigs[tier].soldAmount, purchaseLimit);
    }

    /**
     * @notice Sets price and enables/disables a payment token for a tier
     * @dev Use address(0) for native token (ETH/AVAX). Prices should be in payment token.
     *      Can only be called before freezeConfig() by admin.
     * @param token Payment token address (address(0) for native token)
     * @param defaultPrice Price per sale token in payment token
     * @param couponPrice DEPRECATED - Not used. Coupon allocations are free. Kept for backward compatibility.
     *                    Can be set to 0 or any value - it will be ignored.
     * @param tier The tier to configure
     * @param enabled Whether this payment token is enabled for purchases
     */
    function setTokenPrices(address token, uint256 defaultPrice, uint256 couponPrice, SaleTier tier, bool enabled) public onlyAdmin whenNotFrozen {
        if (enabled) {
            require(defaultPrice > 0, "Default price must be > 0 when enabled");
        }
        // Note: couponPrice is stored but not used - coupons are free allocations
        tierPurchaseOptions[tier][token] = PurchaseOption(defaultPrice, couponPrice, enabled);
    }

    /**
     * @notice Updates price for a payment token in a tier (can be called even after freeze)
     * @dev Use address(0) for native token (ETH/AVAX). Prices should be in payment token.
     *      This function can be called at any time, even after freezeConfig(), by admins or price managers.
     *      Does not change the enabled status of the token (preserves existing enabled state).
     *      If token was never configured and defaultPrice > 0, it will be enabled automatically.
     *      This is the primary function for price updates after configuration freeze.
     * @param token Payment token address (address(0) for native token)
     * @param defaultPrice New price per sale token in payment token (with STANDARD_DECIMALS)
     * @param couponPrice DEPRECATED - Not used. Coupon allocations are free. Kept for backward compatibility.
     *                    Can be set to 0 or any value - it will be ignored.
     * @param tier The tier to update (0 = PrivateSale, 1 = PublicSale)
     */
    function updateTokenPrices(address token, uint256 defaultPrice, uint256 couponPrice, SaleTier tier) public onlyPriceManager {
        PurchaseOption storage opts = tierPurchaseOptions[tier][token];
        // Preserve enabled status, only update prices
        opts.defaultPrice = defaultPrice;
        opts.couponPrice = couponPrice; // Stored but not used - coupons are free allocations
        // If token was never configured, enable it by default
        if (!opts.isEnabled && defaultPrice > 0) {
            require(defaultPrice > 0, "Default price must be > 0 when enabling");
            opts.isEnabled = true;
        }
        // If token is already enabled, ensure price is > 0
        if (opts.isEnabled) {
            require(defaultPrice > 0, "Default price must be > 0 when enabled");
        }
        emit TokenPricesUpdated(token, defaultPrice, couponPrice, tier);
    }

    /**
     * @notice Permanently freezes configuration to prevent further changes
     * @dev Once frozen, configureTier, setTokenPrices, setMerkleRoots, and setTreasury cannot be called.
     *      However, updateTokenPrices() can still be called by price managers and admins to update prices.
     *      This is a one-way operation and cannot be undone.
     */
    function freezeConfig() public onlyAdmin { 
        isFrozen = true;
    }

    /**
     * @notice Allows whitelisted users to purchase tokens in PrivateSale tier
     * @dev Requires valid Merkle proof for whitelist. Uses default price (no coupon discount).
     *      Tier must be active (within time window and not capped).
     * @param amount Amount of sale tokens to purchase
     * @param token Payment token address (address(0) for native token)
     * @param proof Merkle proof for whitelist verification (generated off-chain)
     * @custom:security Protected by reentrancy guard and pausable modifier
     */
    function buyPrivate(uint256 amount, address token, bytes32[] calldata proof) external payable nonReentrant whenNotPaused {
        require(isTierActive(SaleTier.PrivateSale), "PrivateSale not active");
        require(MerkleProof.verify(proof, merkleRootWhitelist, keccak256(abi.encodePacked(msg.sender))), "Not whitelisted");
        
        PurchaseOption storage opts = tierPurchaseOptions[SaleTier.PrivateSale][token];
        require(opts.isEnabled, "Token disabled");
        
        uint256 totalCost = _executePurchase(msg.sender, amount, token, opts.defaultPrice, SaleTier.PrivateSale, false);
        
        // Refund excess native token payment
        if (token == address(0) && msg.value > totalCost) {
            (bool refundSuccess, ) = payable(msg.sender).call{value: msg.value - totalCost}("");
            require(refundSuccess, "Refund failed");
        }
    }

    /**
     * @notice Allows eligible users to claim their free coupon allocation
     * @dev Requires valid Merkle proof for coupon with amount.
     *      Coupon can only be claimed once per user per tier.
     *      Must claim the full allocation amount in a single transaction.
     *      Tier must be active (within time window and not capped).
     * @param couponAmount Amount of tokens to claim (must match Merkle proof)
     * @param couponProof Merkle proof for coupon verification (includes address and amount)
     * @custom:security Protected by reentrancy guard and pausable modifier
     */
    function claimCoupon(uint256 couponAmount, bytes32[] calldata couponProof) external nonReentrant whenNotPaused {
        require(isTierActive(SaleTier.PrivateSale), "PrivateSale not active");
        require(!isCouponRedeemed[msg.sender][SaleTier.PrivateSale], "Coupon already claimed");
        require(couponAmount > 0, "Amount must be > 0");
        
        // Verify coupon proof with amount: keccak256(abi.encodePacked(address, amount))
        bytes32 leaf = keccak256(abi.encodePacked(msg.sender, couponAmount));
        require(MerkleProof.verify(couponProof, merkleRootCoupon, leaf), "Invalid coupon proof");

        TierConfig storage config = tierConfigs[SaleTier.PrivateSale];
        
        // Validation checks (time window only - coupon claims don't affect caps)
        require(block.timestamp >= config.startTime && block.timestamp <= config.endTime, "Outside time window");
        
        // Mark coupon as redeemed - ONLY state change for coupon claims
        isCouponRedeemed[msg.sender][SaleTier.PrivateSale] = true;
        
        emit CouponClaimed(msg.sender, couponAmount, SaleTier.PrivateSale);
    }

    /**
     * @notice Allows whitelisted users with coupons to purchase tokens at discounted price
     * @dev Requires valid Merkle proofs for both whitelist and coupon with amount.
     *      Coupon can only be used once per user per tier.
     *      User can claim their coupon allocation (free) and buy additional tokens in the same transaction.
     *      If total amount > couponAmount, the excess is charged at default price.
     *      Tier must be active (within time window and not capped).
     * @param amount Total amount of sale tokens to purchase (includes coupon allocation)
     * @param couponAmount Amount of free coupon tokens (must match Merkle proof)
     * @param token Payment token address (address(0) for native token)
     * @param whitelistProof Merkle proof for whitelist verification
     * @param couponProof Merkle proof for coupon verification (includes address and amount)
     * @custom:security Protected by reentrancy guard and pausable modifier
     */
    function buyPrivateWithCoupon(uint256 amount, uint256 couponAmount, address token, bytes32[] calldata whitelistProof, bytes32[] calldata couponProof) external payable nonReentrant whenNotPaused {
        require(isTierActive(SaleTier.PrivateSale), "PrivateSale not active");
        require(!isCouponRedeemed[msg.sender][SaleTier.PrivateSale], "Coupon already used");
        require(MerkleProof.verify(whitelistProof, merkleRootWhitelist, keccak256(abi.encodePacked(msg.sender))), "Not WL");
        
        // Verify coupon proof with amount: keccak256(abi.encodePacked(address, amount))
        bytes32 couponLeaf = keccak256(abi.encodePacked(msg.sender, couponAmount));
        require(MerkleProof.verify(couponProof, merkleRootCoupon, couponLeaf), "Invalid coupon proof");
        require(amount >= couponAmount, "Amount must be >= coupon amount");
        require(couponAmount > 0, "Coupon amount must be > 0");

        PurchaseOption storage opts = tierPurchaseOptions[SaleTier.PrivateSale][token];
        require(opts.isEnabled, "Token disabled");

        // Mark coupon as redeemed - ONLY state change for coupon claims
        isCouponRedeemed[msg.sender][SaleTier.PrivateSale] = true;
        
        // Split purchase: coupon allocation is free, excess is charged at default price
        uint256 paidAmount = amount - couponAmount;
        uint256 totalSpent = 0;
        
        // Claim free coupon allocation (no payment required, no state updates except isCouponRedeemed)
        // Note: Token transfer for coupon amount should be handled off-chain via events
        
        // Purchase additional tokens at default price if any
        if (paidAmount > 0) {
            totalSpent = _executePurchase(msg.sender, paidAmount, token, opts.defaultPrice, SaleTier.PrivateSale, false);
        }
        
        // Refund excess native token payment
        if (token == address(0) && msg.value > totalSpent) {
            (bool refundSuccess, ) = payable(msg.sender).call{value: msg.value - totalSpent}("");
            require(refundSuccess, "Refund failed");
        }
    }

    /**
     * @notice Allows anyone to purchase tokens in PublicSale tier
     * @dev No whitelist or coupon required. Open to all addresses.
     *      Tier must be active (within time window and not capped).
     * @param amount Amount of sale tokens to purchase
     * @param token Payment token address (address(0) for native token)
     * @custom:security Protected by reentrancy guard and pausable modifier
     */
    function buyPublic(uint256 amount, address token) external payable nonReentrant whenNotPaused {
        require(isTierActive(SaleTier.PublicSale), "PublicSale not active");
        PurchaseOption storage opts = tierPurchaseOptions[SaleTier.PublicSale][token];
        require(opts.isEnabled, "Token disabled");

        uint256 totalCost = _executePurchase(msg.sender, amount, token, opts.defaultPrice, SaleTier.PublicSale, false);
        
        // Refund excess native token payment
        if (token == address(0) && msg.value > totalCost) {
            (bool refundSuccess, ) = payable(msg.sender).call{value: msg.value - totalCost}("");
            require(refundSuccess, "Refund failed");
        }
    }

    /**
     * @notice Allows whitelisted users to purchase tokens in PrivateSale tier by specifying payment amount
     * @dev Requires valid Merkle proof for whitelist. Uses default price (no coupon discount).
     *      Tier must be active (within time window and not capped).
     *      Calculates token amount from payment amount: tokens = (paymentAmount * PRECISION) / price
     * @param amountToSpend Amount of payment token to spend (in payment token's native decimals)
     * @param token Payment token address (address(0) for native token)
     * @param proof Merkle proof for whitelist verification (generated off-chain)
     * @custom:security Protected by reentrancy guard and pausable modifier
     */
    function buyPrivateWithPayment(uint256 amountToSpend, address token, bytes32[] calldata proof) external payable nonReentrant whenNotPaused {
        require(isTierActive(SaleTier.PrivateSale), "PrivateSale not active");
        require(MerkleProof.verify(proof, merkleRootWhitelist, keccak256(abi.encodePacked(msg.sender))), "Not whitelisted");
        
        PurchaseOption storage opts = tierPurchaseOptions[SaleTier.PrivateSale][token];
        require(opts.isEnabled, "Token disabled");
        require(amountToSpend > 0, "Amount must be > 0");

        // Calculate how many tokens can be purchased with the payment amount
        uint256 tokensToReceive = calculateTokensFromPayment(amountToSpend, opts.defaultPrice, token);
        require(tokensToReceive > 0, "Payment too small");

        uint256 totalSpent = _executePurchaseWithPayment(msg.sender, tokensToReceive, amountToSpend, token, opts.defaultPrice, SaleTier.PrivateSale, false);
        
        // Refund excess native token payment
        if (token == address(0) && msg.value > totalSpent) {
            (bool refundSuccess, ) = payable(msg.sender).call{value: msg.value - totalSpent}("");
            require(refundSuccess, "Refund failed");
        }
    }

    /**
     * @notice Allows whitelisted users with coupons to purchase tokens by specifying payment amount
     * @dev Requires valid Merkle proofs for both whitelist and coupon with amount.
     *      Coupon can only be used once per user per tier.
     *      User can claim their coupon allocation (free) and buy additional tokens with payment.
     *      Calculates token amount from payment amount for additional tokens.
     *      Tier must be active (within time window and not capped).
     * @param amountToSpend Amount of payment token to spend for additional tokens (in payment token's native decimals)
     * @param couponAmount Amount of free coupon tokens (must match Merkle proof)
     * @param token Payment token address (address(0) for native token)
     * @param whitelistProof Merkle proof for whitelist verification
     * @param couponProof Merkle proof for coupon verification (includes address and amount)
     * @custom:security Protected by reentrancy guard and pausable modifier
     */
    function buyPrivateWithCouponWithPayment(uint256 amountToSpend, uint256 couponAmount, address token, bytes32[] calldata whitelistProof, bytes32[] calldata couponProof) external payable nonReentrant whenNotPaused {
        require(isTierActive(SaleTier.PrivateSale), "PrivateSale not active");
        require(!isCouponRedeemed[msg.sender][SaleTier.PrivateSale], "Coupon already used");
        require(MerkleProof.verify(whitelistProof, merkleRootWhitelist, keccak256(abi.encodePacked(msg.sender))), "Not WL");
        
        // Verify coupon proof with amount: keccak256(abi.encodePacked(address, amount))
        bytes32 couponLeaf = keccak256(abi.encodePacked(msg.sender, couponAmount));
        require(MerkleProof.verify(couponProof, merkleRootCoupon, couponLeaf), "Invalid coupon proof");
        require(couponAmount > 0, "Coupon amount must be > 0");
        require(amountToSpend > 0, "Amount must be > 0");

        PurchaseOption storage opts = tierPurchaseOptions[SaleTier.PrivateSale][token];
        require(opts.isEnabled, "Token disabled");

        // Mark coupon as redeemed - ONLY state change for coupon claims
        isCouponRedeemed[msg.sender][SaleTier.PrivateSale] = true;

        // Claim free coupon allocation (no payment required, no state updates except isCouponRedeemed)
        // Note: Token transfer for coupon amount should be handled off-chain via events

        // Calculate additional tokens that can be purchased with payment
        uint256 additionalTokens = calculateTokensFromPayment(amountToSpend, opts.defaultPrice, token);
        require(additionalTokens > 0, "Payment too small");

        // Purchase additional tokens at default price
        uint256 totalSpent = _executePurchaseWithPayment(msg.sender, additionalTokens, amountToSpend, token, opts.defaultPrice, SaleTier.PrivateSale, false);
        
        // Refund excess native token payment
        if (token == address(0) && msg.value > totalSpent) {
            (bool refundSuccess, ) = payable(msg.sender).call{value: msg.value - totalSpent}("");
            require(refundSuccess, "Refund failed");
        }
    }

    /**
     * @notice Allows anyone to purchase tokens in PublicSale tier by specifying payment amount
     * @dev No whitelist or coupon required. Open to all addresses.
     *      Tier must be active (within time window and not capped).
     *      Calculates token amount from payment amount: tokens = (paymentAmount * PRECISION) / price
     * @param amountToSpend Amount of payment token to spend (in payment token's native decimals)
     * @param token Payment token address (address(0) for native token)
     * @custom:security Protected by reentrancy guard and pausable modifier
     */
    function buyPublicWithPayment(uint256 amountToSpend, address token) external payable nonReentrant whenNotPaused {
        require(isTierActive(SaleTier.PublicSale), "PublicSale not active");
        PurchaseOption storage opts = tierPurchaseOptions[SaleTier.PublicSale][token];
        require(opts.isEnabled, "Token disabled");
        require(amountToSpend > 0, "Amount must be > 0");

        // Calculate how many tokens can be purchased with the payment amount
        uint256 tokensToReceive = calculateTokensFromPayment(amountToSpend, opts.defaultPrice, token);
        require(tokensToReceive > 0, "Payment too small");

        uint256 totalSpent = _executePurchaseWithPayment(msg.sender, tokensToReceive, amountToSpend, token, opts.defaultPrice, SaleTier.PublicSale, false);
        
        // Refund excess native token payment
        if (token == address(0) && msg.value > totalSpent) {
            (bool refundSuccess, ) = payable(msg.sender).call{value: msg.value - totalSpent}("");
            require(refundSuccess, "Refund failed");
        }
    }

    /**
     * @notice Internal function that executes the purchase logic
     * @dev Implements CEI pattern (Checks-Effects-Interactions):
     *      1. Checks: Validate time window, caps, and limits
     *      2. Effects: Update state variables
     *      3. Interactions: Transfer payment to treasury (if price > 0)
     * @param user Address making the purchase
     * @param amount Amount of sale tokens to purchase
     * @param token Payment token address (address(0) for native)
     * @param price Price per token in payment token (0 for free coupon claims)
     * @param tier Sale tier for this purchase
     * @param isCoupon Whether this purchase uses coupon discount
     * @custom:security Uses SafeERC20 for ERC20 transfers, .call{} for native transfers
     */
    function _executePurchase(address user, uint256 amount, address token, uint256 price, SaleTier tier, bool isCoupon) internal returns (uint256 totalCost) {
        TierConfig storage config = tierConfigs[tier];
        
        // Validation checks
        require(block.timestamp >= config.startTime && block.timestamp <= config.endTime, "Outside time window");
        require(config.soldAmount + amount <= config.allocationCap, "Tier cap exceeded");
        require(totalSold + amount <= totalHardCap, "Hard cap exceeded");
        // Purchase limit check: coupon claims (isCoupon=true, price=0) do NOT count towards purchase limit
        if (!isCoupon || price > 0) {
            require(userPurchases[user][tier] + amount <= config.purchaseLimit, "User limit exceeded");
        }

        totalCost = 0;
        if (price > 0) {
            totalCost = calculateCostCeil(amount, price, token);
            
            // Validate payment amount for native token
            if (token == address(0)) { 
                require(msg.value >= totalCost, "Insuff. payment");
            }
        }

        // State updates (CEI pattern: Effects before Interactions)
        userPurchases[user][tier] += amount;
        config.soldAmount += amount;
        totalSold += amount;

        // Track buyers for pagination queries
        if (!hasBoughtInTier[tier][user]) {
            tierBuyers[tier].push(user);
            hasBoughtInTier[tier][user] = true;
        }

        // Payment processing (Interactions - after state updates)
        // Only process payment if price > 0 (free coupon claims have price = 0)
        if (price > 0 && totalCost > 0) {
            if (token == address(0)) { 
                // Native token payment (ETH/AVAX)
                (bool treasurySuccess, ) = payable(treasury).call{value: totalCost}("");
                require(treasurySuccess, "Treasury transfer failed");
            } else {
                // ERC20 token payment
                IERC20(token).safeTransferFrom(user, treasury, totalCost);
            }
        }

        // Emit appropriate event
        if (isCoupon) {
            emit TokensPurchasedWithCoupon(user, amount, token, price, tier);
        } else {
            emit TokensPurchased(user, amount, token, price, tier);
        }
    }

    /**
     * @notice Internal function that executes the purchase logic when payment amount is specified
     * @dev Similar to _executePurchase but uses exact payment amount instead of calculating from token amount
     *      Implements CEI pattern (Checks-Effects-Interactions)
     *      Note: Does not handle excess refunds - caller must handle refunds
     * @param user Address making the purchase
     * @param amount Amount of sale tokens to purchase (calculated from payment amount)
     * @param paymentAmount Exact amount of payment token to transfer
     * @param token Payment token address (address(0) for native)
     * @param price Price per token in payment token
     * @param tier Sale tier for this purchase
     * @param isCoupon Whether this purchase uses coupon discount
     * @return paymentAmount The actual amount that was paid
     * @custom:security Uses SafeERC20 for ERC20 transfers, .call{} for native transfers
     */
    function _executePurchaseWithPayment(address user, uint256 amount, uint256 paymentAmount, address token, uint256 price, SaleTier tier, bool isCoupon) internal returns (uint256) {
        TierConfig storage config = tierConfigs[tier];
        
        // Validation checks
        require(block.timestamp >= config.startTime && block.timestamp <= config.endTime, "Outside time window");
        require(config.soldAmount + amount <= config.allocationCap, "Tier cap exceeded");
        require(totalSold + amount <= totalHardCap, "Hard cap exceeded");
        // Purchase limit check: coupon claims (isCoupon=true, price=0) do NOT count towards purchase limit
        if (!isCoupon || price > 0) {
            require(userPurchases[user][tier] + amount <= config.purchaseLimit, "User limit exceeded");
        }

        // Validate payment amount for native token
        if (token == address(0)) { 
            require(msg.value >= paymentAmount, "Insuff. payment");
        }

        // State updates (CEI pattern: Effects before Interactions)
        // Only update userPurchases if this is NOT a free coupon claim (isCoupon=true, price=0)
        // Coupon claims do NOT count towards purchase limit
        if (!isCoupon || price > 0) {
            userPurchases[user][tier] += amount;
        }
        config.soldAmount += amount;
        totalSold += amount;

        // Track buyers for pagination queries
        if (!hasBoughtInTier[tier][user]) {
            tierBuyers[tier].push(user);
            hasBoughtInTier[tier][user] = true;
        }

        // Payment processing (Interactions - after state updates)
        if (token == address(0)) { 
            // Native token payment (ETH/AVAX)
            (bool treasurySuccess, ) = payable(treasury).call{value: paymentAmount}("");
            require(treasurySuccess, "Treasury transfer failed");
        } else {
            // ERC20 token payment - transfer exact payment amount
            IERC20(token).safeTransferFrom(user, treasury, paymentAmount);
        }

        // Emit appropriate event
        if (isCoupon) {
            emit TokensPurchasedWithCoupon(user, amount, token, price, tier);
        } else {
            emit TokensPurchased(user, amount, token, price, tier);
        }
        
        return paymentAmount;
    }

    /**
     * @notice Withdraws any native token balance to treasury
     * @dev Useful for recovering excess payments or accidentally sent funds
     * @custom:security Only callable by admin. Uses .call{} for native transfer.
     */
    function withdrawNative() external onlyAdmin {
        uint256 balance = address(this).balance;
        if (balance > 0) {
            (bool success, ) = payable(treasury).call{value: balance}("");
            require(success, "Withdraw failed");
        }
    }

    /**
     * @notice Withdraws any ERC20 token balance to treasury
     * @dev Useful for recovering accidentally sent ERC20 tokens
     * @param token Address of the ERC20 token to withdraw
     * @custom:security Only callable by admin. Uses SafeERC20 for transfer.
     */
    function withdrawERC20(address token) external onlyAdmin {
        uint256 balance = IERC20(token).balanceOf(address(this));
        if (balance > 0) {
            IERC20(token).safeTransfer(treasury, balance);
        }
    }

    /**
     * @notice Sets the Merkle roots for whitelist and coupon verification
     * @dev Roots should be generated off-chain from address lists using the same
     *      encoding: keccak256(abi.encodePacked(address))
     * @param _whitelist Merkle root of the whitelist address tree
     * @param _coupon Merkle root of the coupon address tree
     * @custom:security Only callable before freezeConfig()
     */
    function setMerkleRoots(bytes32 _whitelist, bytes32 _coupon) external onlyAdmin whenNotFrozen {
        merkleRootWhitelist = _whitelist;
        merkleRootCoupon = _coupon;
    }
    
    /**
     * @notice Updates the treasury address that receives payments
     * @dev Can only be changed before configuration is frozen
     * @param _treasury New treasury address
     * @custom:security Only callable before freezeConfig()
     */
    function setTreasury(address _treasury) external onlyAdmin whenNotFrozen {
        require(_treasury != address(0), "Treasury cannot be zero address");
        treasury = _treasury;
    }

    /**
     * @notice Manually changes the current sale tier (admin override)
     * @dev Allows admin to manually set currentTier for informational purposes.
     *      Note: This does not affect purchase eligibility - tiers are determined by
     *      their individual time windows and caps via isTierActive().
     * @param _tier New tier to set (0 = PrivateSale, 1 = PublicSale, 2 = Closed)
     * @custom:security Only callable by admin. Emits TierChanged event.
     */
    function manualChangeTier(SaleTier _tier) external onlyAdmin {
        currentTier = _tier;
        emit TierChanged(_tier);
    }

    /**
     * @notice Synchronizes a purchase made on another chain
     * @dev Only callable by addresses with SYNC_ROLE
     *      Updates user purchase limits and tier/total sold amounts
     *      Does NOT handle payment - payment was already processed on the source chain
     * @param user Address that made the purchase on another chain
     * @param amount Amount of sale tokens purchased
     * @param tier Sale tier in which the purchase occurred
     * @custom:security Only callable by SYNC_ROLE. Protected by reentrancy guard.
     */
    function syncPurchase(address user, uint256 amount, SaleTier tier) external nonReentrant onlySyncManager {
        require(user != address(0), "Invalid user address");
        require(amount > 0, "Amount must be > 0");
        
        TierConfig storage config = tierConfigs[tier];
        
        require(config.soldAmount + amount <= config.allocationCap, "Tier cap exceeded");
        require(totalSold + amount <= totalHardCap, "Hard cap exceeded");
        require(userPurchases[user][tier] + amount <= config.purchaseLimit, "User limit exceeded");
        
        userPurchases[user][tier] += amount;
        config.soldAmount += amount;
        totalSold += amount;
        
        if (!hasBoughtInTier[tier][user]) {
            tierBuyers[tier].push(user);
            hasBoughtInTier[tier][user] = true;
        }
        
        emit PurchaseSynced(user, amount, tier);
    }

    /**
     * @notice Synchronizes a coupon redemption from another chain
     * @dev Only callable by addresses with SYNC_ROLE
     *      Marks the coupon as redeemed for the user in the specified tier
     *      Updates state to reflect the coupon claim (amount, purchase tracking, etc.)
     * @param user Address that redeemed the coupon on another chain
     * @param couponAmount Amount of coupon tokens that were claimed
     * @param tier Sale tier in which the coupon was redeemed
     * @custom:security Only callable by SYNC_ROLE. Protected by reentrancy guard.
     */
    function syncCouponRedemption(address user, uint256 couponAmount, SaleTier tier) external nonReentrant onlySyncManager {
        require(user != address(0), "Invalid user address");
        require(couponAmount > 0, "Coupon amount must be > 0");
        require(!isCouponRedeemed[user][tier], "Coupon already redeemed");
        
        TierConfig storage config = tierConfigs[tier];
        
        // Validation checks (time window only - coupon claims don't affect caps)
        require(block.timestamp >= config.startTime && block.timestamp <= config.endTime, "Outside time window");
        
        // Mark coupon as redeemed - ONLY state change for coupon claims
        isCouponRedeemed[user][tier] = true;
        
        emit CouponRedemptionSynced(user, couponAmount, tier);
    }
}