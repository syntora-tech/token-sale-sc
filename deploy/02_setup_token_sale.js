const { ethers } = require("hardhat");
const fs = require("fs");
const path = require("path");
const {
	loadAddresses,
	loadCouponEntries,
	generateMerkleTree,
	generateMerkleTreeWithAmounts,
} = require("../scripts/generate-merkle");

/**
 * Setup script for TokenSaleLedger
 *
 * This script configures all parameters and freezes the contract.
 *
 * Environment variables (all optional, will use defaults if not set):
 * - PRIVATE_SALE_START_TIME: Unix timestamp, "now", or relative time (default: now + 1 hour)
 *   Examples: "now", "+1h", "+7d", "1704067200"
 * - PRIVATE_SALE_END_TIME: Unix timestamp or relative time (default: now + 1 day)
 *   Note: Relative times are calculated from START_TIME, not current time
 *   Example: If START_TIME is "now" and END_TIME is "+365d", sale lasts 1 year
 * - PRIVATE_SALE_ALLOCATION_CAP: Token amount (default: 500000)
 * - PRIVATE_SALE_COUPON_ALLOCATION: Token amount (default: 100000)
 * - PRIVATE_SALE_PURCHASE_LIMIT: Token amount per user (default: 50000)
 *
 * - PUBLIC_SALE_START_TIME: Unix timestamp, "now", or relative time (default: PRIVATE_SALE_END_TIME)
 * - PUBLIC_SALE_END_TIME: Unix timestamp or relative time (default: PRIVATE_SALE_END_TIME + 7 days)
 *   Note: Relative times are calculated from START_TIME, not current time
 * - PUBLIC_SALE_ALLOCATION_CAP: Token amount (default: 500000)
 * - PUBLIC_SALE_PURCHASE_LIMIT: Token amount per user (default: 100000)
 *
 * - PAYMENT_TOKEN_ADDRESS: ERC20 token address (use "0x0000000000000000000000000000000000000000" for native token)
 * - PRIVATE_SALE_DEFAULT_PRICE: Price per token (default: 0.1 ETH/token)
 * - PRIVATE_SALE_COUPON_PRICE: DEPRECATED - Not used. Coupons are now free allocations.
 *                              Can be set to 0 or any value (default: 0)
 * - PUBLIC_SALE_DEFAULT_PRICE: Price per token (default: 0.15 ETH/token)
 *
 * - MERKLE_ROOT_WHITELIST: Merkle root for whitelist
 *   - For non-mainnet: Auto-generated from data/whitelist.json if not set
 *   - Merkle proof files (whitelist-merkle.json) are automatically generated/updated
 *   - For mainnet: Must be set via environment variable
 * - MERKLE_ROOT_COUPON: Merkle root for coupons
 *   - For non-mainnet: Auto-generated from data/coupon.json if not set
 *   - Merkle proof files (coupon-merkle.json) are automatically generated/updated
 *   - For mainnet: Must be set via environment variable
 */

module.exports = async ({ getNamedAccounts, deployments, network }) => {
	const { log, get } = deployments;
	const { deployer } = await getNamedAccounts();

	// Load config file if provided
	let config = null;
	const configFile = process.env.CONFIG_FILE;
	if (configFile && fs.existsSync(configFile)) {
		try {
			const configContent = fs.readFileSync(configFile, "utf-8");
			config = JSON.parse(configContent);
			log(`📋 Loaded configuration from: ${configFile}`);
		} catch (error) {
			log(`⚠️  Failed to load config file: ${error.message}`);
		}
	} else {
		// Try to auto-detect config based on network
		const isMainnet =
			network.live &&
			!network.name.includes("test") &&
			!network.name.includes("dev") &&
			network.name !== "hardhat" &&
			network.name !== "localhost";

		const defaultConfigFile = isMainnet
			? path.join(__dirname, "..", "config", "mainnet.json")
			: path.join(__dirname, "..", "config", "testnet.json");

		if (fs.existsSync(defaultConfigFile)) {
			try {
				const configContent = fs.readFileSync(defaultConfigFile, "utf-8");
				config = JSON.parse(configContent);
				log(`📋 Auto-loaded configuration from: ${defaultConfigFile}`);
			} catch (error) {
				log(`⚠️  Failed to load default config: ${error.message}`);
			}
		}
	}

	log("\n==========================================");
	log(`Setting up TokenSaleLedger on ${network.name}`);
	log("==========================================\n");

	// Get deployed contract
	let tokenSaleDeployment;
	try {
		tokenSaleDeployment = await get("TokenSaleLedger");
	} catch (error) {
		throw new Error("TokenSaleLedger not deployed. Run deploy script first.");
	}

	const TokenSaleLedger = await ethers.getContractFactory("TokenSaleLedger");
	const tokenSale = TokenSaleLedger.attach(tokenSaleDeployment.address);

	log(`TokenSaleLedger address: ${tokenSale.address}`);
	log(`Deployer: ${deployer}\n`);

	// Verify deployer has admin role
	const ADMIN_ROLE = await tokenSale.ADMIN_ROLE();
	const hasAdminRole = await tokenSale.hasRole(ADMIN_ROLE, deployer);
	if (!hasAdminRole) {
		throw new Error(
			`Deployer ${deployer} does not have ADMIN_ROLE. Cannot setup contract.`,
		);
	}

	// Check if already frozen
	const isFrozen = await tokenSale.isFrozen();
	if (isFrozen) {
		log("⚠️  Contract is already frozen. Skipping setup.");
		log("   To reconfigure, you would need to deploy a new contract.\n");
		return;
	}

	// Helper to parse time (supports Unix timestamp, "now", or relative time like "+1d", "+1h", "-1h")
	// If baseTime is provided, relative times are calculated from baseTime instead of now
	function parseTime(timeStr, defaultOffset = 0, baseTime = null) {
		if (!timeStr) {
			return Math.floor(Date.now() / 1000) + defaultOffset;
		}

		// Special keyword: "now"
		if (timeStr === "now") {
			return Math.floor(Date.now() / 1000);
		}

		// Check if it's a relative time (e.g., "+1d", "+1h", "-1h")
		if (timeStr.startsWith("+") || timeStr.startsWith("-")) {
			const base = baseTime !== null ? baseTime : Math.floor(Date.now() / 1000);
			const match = timeStr.match(/^([+-])(\d+)([smhd])$/);
			if (match) {
				const sign = match[1];
				const value = parseInt(match[2]);
				const unit = match[3];
				const multipliers = { s: 1, m: 60, h: 3600, d: 86400 };
				const offset = value * multipliers[unit];
				return sign === "+" ? base + offset : base - offset;
			}
		}

		// Otherwise, treat as Unix timestamp
		return parseInt(timeStr);
	}

	// Helper to get config value (env var > config file > default)
	function getConfigValue(envVar, configPath, defaultValue) {
		if (process.env[envVar]) {
			return process.env[envVar];
		}
		if (config && configPath) {
			const keys = configPath.split(".");
			let value = config;
			for (const key of keys) {
				if (value && typeof value === "object" && key in value) {
					value = value[key];
				} else {
					value = null;
					break;
				}
			}
			if (value !== null && value !== undefined && value !== "") {
				return value;
			}
		}
		return defaultValue;
	}

	// Helper to parse token amount (supports decimals)
	function parseTokenAmount(amountStr, defaultAmount) {
		if (!amountStr) {
			return ethers.utils.parseUnits(defaultAmount.toString(), 18);
		}
		return ethers.utils.parseUnits(amountStr, 18);
	}

	// Helper to parse price (supports decimals)
	function parsePrice(priceStr, defaultPrice, tokenDecimals) {
		if (!priceStr) {
			return ethers.utils.parseUnits(defaultPrice.toString(), tokenDecimals);
		}
		return ethers.utils.parseUnits(priceStr, 18);
	}

	// Get current time
	const now = Math.floor(Date.now() / 1000);
	const oneHour = 3600;
	const oneDay = 86400;
	const sevenDays = 7 * oneDay;

	// ===== Configure Private Sale Tier =====
	log("📋 Configuring Private Sale tier...");

	let privateSaleStartTime = parseTime(
		getConfigValue(
			"PRIVATE_SALE_START_TIME",
			"tiers.privateSale.startTime",
			null,
		),
		oneHour,
	);
	// Parse endTime relative to startTime (not current time)
	const privateSaleEndTime = parseTime(
		getConfigValue("PRIVATE_SALE_END_TIME", "tiers.privateSale.endTime", null),
		oneDay,
		privateSaleStartTime, // Use startTime as base for relative endTime
	);
	const privateSaleAllocationCap = parseTokenAmount(
		getConfigValue(
			"PRIVATE_SALE_ALLOCATION_CAP",
			"tiers.privateSale.allocationCap",
			"500000",
		),
		"500000",
	);
	const privateSalePurchaseLimit = parseTokenAmount(
		getConfigValue(
			"PRIVATE_SALE_PURCHASE_LIMIT",
			"tiers.privateSale.purchaseLimit",
			"50000",
		),
		"50000",
	);

	// Validate and adjust times
	if (privateSaleStartTime > now) {
		log(
			`  ⚠️  WARNING: Private Sale start time is in the future. Adjusting to current time.`,
		);
		privateSaleStartTime = now;
	}
	if (privateSaleStartTime >= privateSaleEndTime) {
		throw new Error("Private Sale start time must be before end time");
	}

	log(`  Start Time: ${new Date(privateSaleStartTime * 1000).toISOString()}`);
	log(`  End Time: ${new Date(privateSaleEndTime * 1000).toISOString()}`);
	log(
		`  Allocation Cap: ${ethers.utils.formatUnits(privateSaleAllocationCap, 18)} tokens`,
	);
	log(
		`  Purchase Limit: ${ethers.utils.formatUnits(privateSalePurchaseLimit, 18)} tokens per user`,
	);

	try {
		const tx1 = await tokenSale.configureTier(
			0, // PrivateSale
			privateSaleStartTime,
			privateSaleEndTime,
			privateSaleAllocationCap,
			privateSalePurchaseLimit,
		);
		await tx1.wait();
		log("  ✅ Private Sale tier configured\n");
	} catch (error) {
		throw new Error(`Failed to configure Private Sale tier: ${error.message}`);
	}

	// ===== Configure Public Sale Tier =====
	log("📋 Configuring Public Sale tier...");

	let publicSaleStartTime = parseTime(
		getConfigValue(
			"PUBLIC_SALE_START_TIME",
			"tiers.publicSale.startTime",
			null,
		),
		privateSaleEndTime,
	);
	// Parse endTime relative to startTime (not current time)
	const publicSaleEndTime = parseTime(
		getConfigValue("PUBLIC_SALE_END_TIME", "tiers.publicSale.endTime", null),
		privateSaleEndTime + sevenDays,
		publicSaleStartTime, // Use startTime as base for relative endTime
	);
	const publicSaleAllocationCap = parseTokenAmount(
		getConfigValue(
			"PUBLIC_SALE_ALLOCATION_CAP",
			"tiers.publicSale.allocationCap",
			"500000",
		),
		"500000",
	);
	const publicSalePurchaseLimit = parseTokenAmount(
		getConfigValue(
			"PUBLIC_SALE_PURCHASE_LIMIT",
			"tiers.publicSale.purchaseLimit",
			"100000",
		),
		"100000",
	);

	// Validate and adjust times
	if (publicSaleStartTime > now) {
		log(
			`  ⚠️  WARNING: Public Sale start time is in the future. Adjusting to current time.`,
		);
		publicSaleStartTime = now;
	}
	if (publicSaleStartTime >= publicSaleEndTime) {
		throw new Error("Public Sale start time must be before end time");
	}

	log(`  Start Time: ${new Date(publicSaleStartTime * 1000).toISOString()}`);
	log(`  End Time: ${new Date(publicSaleEndTime * 1000).toISOString()}`);
	log(
		`  Allocation Cap: ${ethers.utils.formatUnits(publicSaleAllocationCap, 18)} tokens`,
	);
	log(
		`  Purchase Limit: ${ethers.utils.formatUnits(publicSalePurchaseLimit, 18)} tokens per user`,
	);

	try {
		const tx2 = await tokenSale.configureTier(
			1, // PublicSale
			publicSaleStartTime,
			publicSaleEndTime,
			publicSaleAllocationCap,
			publicSalePurchaseLimit,
		);
		await tx2.wait();
		log("  ✅ Public Sale tier configured\n");
	} catch (error) {
		throw new Error(`Failed to configure Public Sale tier: ${error.message}`);
	}

	// ===== Set Payment Token Prices =====
	log("💰 Setting payment token prices...");

	// Get payment tokens from config or use single token from env
	let paymentTokens = [];

	if (!config) {
		log(`  ⚠️  No config loaded - will use env/default values`);
	} else if (!config.paymentTokens) {
		log(
			`  ⚠️  Config loaded but no paymentTokens found - will use env/default values`,
		);
	} else {
		log(
			`  🔍 Config loaded, checking paymentTokens structure for network: ${network.name}`,
		);
		// Check if paymentTokens is an object with eth/hype structure
		if (config.paymentTokens.eth || config.paymentTokens.hype) {
			// New structure: paymentTokens.eth for dev, paymentTokens.hype for dev2
			let paymentTokenGroup = null;
			if (network.name === "dev") {
				paymentTokenGroup = config.paymentTokens.eth;
				log(`  📋 Using paymentTokens.eth for dev network`);
			} else if (network.name === "dev2") {
				paymentTokenGroup = config.paymentTokens.hype;
				log(`  📋 Using paymentTokens.hype for dev2 network`);
			} else {
				// For other networks, try eth first, then hype
				paymentTokenGroup =
					config.paymentTokens.eth || config.paymentTokens.hype;
				if (paymentTokenGroup) {
					log(
						`  📋 Using paymentTokens.${config.paymentTokens.eth ? "eth" : "hype"} for ${network.name} network`,
					);
				}
			}

			if (paymentTokenGroup && Array.isArray(paymentTokenGroup)) {
				paymentTokens = paymentTokenGroup;
				log(`  ✅ Found ${paymentTokens.length} payment token(s) in config`);
			} else {
				log(
					`  ⚠️  No payment tokens found for ${network.name}, falling back to env/default`,
				);
			}
		} else if (Array.isArray(config.paymentTokens)) {
			// Legacy format: flat array
			paymentTokens = config.paymentTokens;
			log(
				`  ✅ Found ${paymentTokens.length} payment token(s) in config (legacy format)`,
			);
		} else {
			log(
				`  ⚠️  paymentTokens exists but has unexpected format, falling back to env/default`,
			);
		}
	}

	// Fallback to single token from env or default if no tokens found in config
	if (paymentTokens.length === 0) {
		const paymentTokenAddress =
			process.env.PAYMENT_TOKEN_ADDRESS || ethers.constants.AddressZero;
		const privateSaleDefaultPrice = parsePrice(
			getConfigValue("PRIVATE_SALE_DEFAULT_PRICE", null, "0.1"),
			"0.1",
		);
		// NOTE: PRIVATE_SALE_COUPON_PRICE is deprecated - coupons are now free allocations
		// Setting to 0 for clarity, but any value will work (it's not used in contract logic)
		const privateSaleCouponPrice = parsePrice(
			getConfigValue("PRIVATE_SALE_COUPON_PRICE", null, "0"),
			"0",
		);
		const publicSaleDefaultPrice = parsePrice(
			getConfigValue("PUBLIC_SALE_DEFAULT_PRICE", null, "0.15"),
			"0.15",
		);

		paymentTokens = [
			{
				address: paymentTokenAddress,
				name:
					paymentTokenAddress === ethers.constants.AddressZero
						? "Native Token"
						: "ERC20",
				symbol:
					paymentTokenAddress === ethers.constants.AddressZero
						? "ETH"
						: "TOKEN",
				privateSale: {
					defaultPrice: privateSaleDefaultPrice.toString(),
					couponPrice: privateSaleCouponPrice.toString(),
					enabled: true,
				},
				publicSale: {
					defaultPrice: publicSaleDefaultPrice.toString(),
					couponPrice: "0",
					enabled: true,
				},
			},
		];
		log(`  Using fallback: single token from env/default`);
	}

	// Configure each payment token
	for (const tokenConfig of paymentTokens) {
		let tokenAddress = tokenConfig.address || ethers.constants.AddressZero;

		// Handle special keywords for deployed contracts
		// IMPORTANT: Mock tokens (MockUSDC, MockUSDT, MockSOL) are NEVER redeployed
		// They are always reused from previous deployments, ensuring stable addresses
		if (tokenAddress && typeof tokenAddress === "string") {
			// Check if it's a reference to a deployed contract
			const tokenAddressLower = tokenAddress.toLowerCase();
			if (
				tokenAddressLower === "mockerc20" ||
				tokenAddressLower === "mockusdc" ||
				tokenAddressLower === "mockusdt" ||
				tokenAddressLower === "mocksol"
			) {
				try {
					// Try to get deployment with the exact name (case-sensitive in deployments)
					// This will reuse existing token if already deployed
					const tokenDeployment = await get(tokenAddress);
					tokenAddress = tokenDeployment.address;
					log(
						`  📦 Using existing ${tokenConfig.name || tokenAddress} at: ${tokenAddress}`,
					);
					log(`     ✅ Token reused from previous deployment (not redeployed)`);
				} catch (error) {
					const tokenName = tokenConfig.name || tokenAddress;
					log(`  ⚠️  Skipping ${tokenName}: ${tokenAddress} not deployed`);
					log(`     Deploy ${tokenAddress} first or use a valid address`);
					continue;
				}
			}
		}

		// Skip tokens with invalid addresses (e.g., placeholders like "0x...")
		if (
			tokenAddress !== ethers.constants.AddressZero &&
			!ethers.utils.isAddress(tokenAddress)
		) {
			const tokenName = tokenConfig.name || "Unknown";
			log(`  ⚠️  Skipping ${tokenName}: Invalid address (${tokenAddress})`);
			if (tokenConfig.note) {
				log(`     Note: ${tokenConfig.note}`);
			}
			continue;
		}

		const tokenName =
			tokenConfig.name ||
			(tokenAddress === ethers.constants.AddressZero
				? "Native Token"
				: "ERC20");
		const tokenSymbol =
			tokenConfig.symbol ||
			(tokenAddress === ethers.constants.AddressZero ? "ETH" : "TOKEN");

		if (tokenAddress === ethers.constants.AddressZero) {
			log(`\n  Token: ${tokenName} (${tokenSymbol}) - Native token`);
		} else {
			log(`\n  Token: ${tokenName} (${tokenSymbol}) - ${tokenAddress}`);
		}

		// Parse prices for Private Sale
		const privateSaleDefaultPrice = parsePrice(
			tokenConfig.privateSale?.defaultPrice || "0.1",
			"0.1",
			tokenConfig.decimals || 18,
		);
		// NOTE: couponPrice is deprecated - coupons are now free allocations
		// Setting to 0 for clarity, but any value will work (it's not used)
		const privateSaleCouponPrice = parsePrice(
			tokenConfig.privateSale?.couponPrice || "0",
			"0",
			tokenConfig.decimals || 18,
		);
		const privateSaleEnabled = tokenConfig.privateSale?.enabled !== false;

		// Parse prices for Public Sale
		const publicSaleDefaultPrice = parsePrice(
			tokenConfig.publicSale?.defaultPrice || "0.15",
			"0.15",
			tokenConfig.decimals || 18,
		);
		const publicSaleCouponPrice = parsePrice(
			tokenConfig.publicSale?.couponPrice || "0",
			"0",
			tokenConfig.decimals || 18,
		);
		const publicSaleEnabled = tokenConfig.publicSale?.enabled !== false;

		log(`    Private Sale:`);
		log(
			`      Default Price: ${ethers.utils.formatUnits(privateSaleDefaultPrice, 18)} ${tokenSymbol} per token`,
		);
		log(
			`      Coupon Price: ${ethers.utils.formatUnits(privateSaleCouponPrice, 18)} ${tokenSymbol} per token (DEPRECATED - coupons are free)`,
		);
		log(`      Enabled: ${privateSaleEnabled}`);
		log(`    Public Sale:`);
		log(
			`      Default Price: ${ethers.utils.formatUnits(publicSaleDefaultPrice, 18)} ${tokenSymbol} per token`,
		);
		log(`      Enabled: ${publicSaleEnabled}`);

		try {
			// Set prices for Private Sale
			if (privateSaleEnabled) {
				const tx3 = await tokenSale.setTokenPrices(
					tokenAddress,
					privateSaleDefaultPrice,
					privateSaleCouponPrice,
					0, // PrivateSale
					true, // enabled
				);
				await tx3.wait();
				log(`    ✅ Private Sale prices set`);
			}

			// Set prices for Public Sale
			if (publicSaleEnabled) {
				const tx4 = await tokenSale.setTokenPrices(
					tokenAddress,
					publicSaleDefaultPrice,
					0, // No coupon price for public sale
					1, // PublicSale
					true, // enabled
				);
				await tx4.wait();
				log(`    ✅ Public Sale prices set`);
			}
		} catch (error) {
			throw new Error(
				`Failed to set token prices for ${tokenName}: ${error.message}`,
			);
		}
	}
	log(""); // Empty line after all tokens

	// ===== Set Merkle Roots =====
	log("🌳 Setting Merkle roots...");

	let merkleRootWhitelist = getConfigValue(
		"MERKLE_ROOT_WHITELIST",
		"merkleRoots.whitelist",
		null,
	);
	let merkleRootCoupon = getConfigValue(
		"MERKLE_ROOT_COUPON",
		"merkleRoots.coupon",
		null,
	);

	// For non-mainnet networks, generate Merkle roots from default files if not provided
	// Mainnet networks: mainnet, ethereum, bsc, polygon, avalanche, etc.
	const isMainnet =
		network.live &&
		!network.name.includes("test") &&
		!network.name.includes("dev") &&
		network.name !== "hardhat" &&
		network.name !== "localhost";

	if (!isMainnet) {
		if (!merkleRootWhitelist || !merkleRootCoupon) {
			log("  📝 Generating Merkle roots from default address files...");

			const dataDir = path.join(__dirname, "..", "data");
			const whitelistFile = path.join(dataDir, "whitelist.json");
			const couponFile = path.join(dataDir, "coupon.json");

			// Generate whitelist root (and merkle proofs file) if not provided
			if (!merkleRootWhitelist && fs.existsSync(whitelistFile)) {
				try {
					const whitelistAddresses = loadAddresses(whitelistFile);
					const whitelistResult = generateMerkleTree(whitelistAddresses);
					merkleRootWhitelist = whitelistResult.merkleRoot;
					log(`  ✅ Generated whitelist root from ${whitelistFile}`);
					log(`     Addresses: ${whitelistResult.totalAddresses}`);

					// Persist full Merkle data (root + proofs) to data/whitelist-merkle.json
					const whitelistOutput = {
						merkleRoot: whitelistResult.merkleRoot,
						merkleRootHex: whitelistResult.merkleRoot,
						totalAddresses: whitelistResult.totalAddresses,
						proofs: whitelistResult.proofs,
					};
					const whitelistOutputFile = path.join(
						dataDir,
						"whitelist-merkle.json",
					);
					fs.writeFileSync(
						whitelistOutputFile,
						JSON.stringify(whitelistOutput, null, 2),
					);
					log(`     Merkle file written to: ${whitelistOutputFile}`);
				} catch (error) {
					log(`  ⚠️  Failed to generate whitelist root: ${error.message}`);
					merkleRootWhitelist = ethers.constants.HashZero;
				}
			}

			// Generate coupon root (and merkle proofs file) if not provided
			if (!merkleRootCoupon && fs.existsSync(couponFile)) {
				try {
					// Try to load as coupon entries (with amounts) first
					let couponResult;
					try {
						const couponEntries = loadCouponEntries(couponFile);
						couponResult = generateMerkleTreeWithAmounts(couponEntries);
						log(`  ✅ Generated coupon root with amounts from ${couponFile}`);
						log(`     Addresses: ${couponResult.totalAddresses}`);
					} catch (couponError) {
						// Fallback to legacy format (just addresses)
						log(
							`  ⚠️  Failed to load as coupon entries, trying legacy format: ${couponError.message}`,
						);
						const couponAddresses = loadAddresses(couponFile);
						couponResult = generateMerkleTree(couponAddresses);
						log(
							`  ✅ Generated coupon root from ${couponFile} (legacy format)`,
						);
						log(`     Addresses: ${couponResult.totalAddresses}`);
					}

					merkleRootCoupon = couponResult.merkleRoot;

					// Persist full Merkle data (root + proofs) to data/coupon-merkle.json
					const couponOutput = {
						merkleRoot: couponResult.merkleRoot,
						merkleRootHex: couponResult.merkleRoot,
						totalAddresses: couponResult.totalAddresses,
						proofs: couponResult.proofs,
					};
					const couponOutputFile = path.join(dataDir, "coupon-merkle.json");
					fs.writeFileSync(
						couponOutputFile,
						JSON.stringify(couponOutput, null, 2),
					);
					log(`     Merkle file written to: ${couponOutputFile}`);
				} catch (error) {
					log(`  ⚠️  Failed to generate coupon root: ${error.message}`);
					merkleRootCoupon = ethers.constants.HashZero;
				}
			}
		}
	}

	// Fallback to zero hash if still not set
	merkleRootWhitelist = merkleRootWhitelist || ethers.constants.HashZero;
	merkleRootCoupon = merkleRootCoupon || ethers.constants.HashZero;

	// Validate merkle roots format
	if (
		merkleRootWhitelist !== ethers.constants.HashZero &&
		!ethers.utils.isHexString(merkleRootWhitelist, 32)
	) {
		throw new Error(
			`Invalid whitelist merkle root format: ${merkleRootWhitelist}`,
		);
	}
	if (
		merkleRootCoupon !== ethers.constants.HashZero &&
		!ethers.utils.isHexString(merkleRootCoupon, 32)
	) {
		throw new Error(`Invalid coupon merkle root format: ${merkleRootCoupon}`);
	}

	if (merkleRootWhitelist === ethers.constants.HashZero) {
		if (isMainnet) {
			log("  ⚠️  WARNING: MERKLE_ROOT_WHITELIST not set! Using zero hash.");
			log("     Set MERKLE_ROOT_WHITELIST in .env before freezing!");
		} else {
			log(
				"  ⚠️  WARNING: Using zero hash for whitelist root (no addresses found).",
			);
		}
	} else {
		log(`  Whitelist Root: ${merkleRootWhitelist}`);
	}

	if (merkleRootCoupon === ethers.constants.HashZero) {
		if (isMainnet) {
			log("  ⚠️  WARNING: MERKLE_ROOT_COUPON not set! Using zero hash.");
			log("     Set MERKLE_ROOT_COUPON in .env before freezing!");
		} else {
			log(
				"  ⚠️  WARNING: Using zero hash for coupon root (no addresses found).",
			);
		}
	} else {
		log(`  Coupon Root: ${merkleRootCoupon}`);
	}

	try {
		const tx5 = await tokenSale.setMerkleRoots(
			merkleRootWhitelist,
			merkleRootCoupon,
		);
		await tx5.wait();
		log("  ✅ Merkle roots set\n");
	} catch (error) {
		throw new Error(`Failed to set merkle roots: ${error.message}`);
	}

	// ===== Optional: Update Treasury =====
	if (
		process.env.TREASURY_ADDRESS &&
		process.env.TREASURY_ADDRESS !== (await tokenSale.treasury())
	) {
		log("🏦 Updating treasury address...");
		const newTreasury = process.env.TREASURY_ADDRESS;
		if (!ethers.utils.isAddress(newTreasury)) {
			throw new Error(`Invalid treasury address: ${newTreasury}`);
		}
		try {
			const txTreasury = await tokenSale.setTreasury(newTreasury);
			await txTreasury.wait();
			log(`  ✅ Treasury updated to: ${newTreasury}\n`);
		} catch (error) {
			throw new Error(`Failed to update treasury: ${error.message}`);
		}
	}

	// ===== Freeze Configuration =====
	log("🔒 Freezing configuration...");

	try {
		const tx6 = await tokenSale.freezeConfig();
		await tx6.wait();
		log("  ✅ Configuration frozen\n");
	} catch (error) {
		throw new Error(`Failed to freeze configuration: ${error.message}`);
	}

	// Verify setup
	const frozen = await tokenSale.isFrozen();
	const privateTier = await tokenSale.tierConfigs(0);
	const publicTier = await tokenSale.tierConfigs(1);
	const currentTier = await tokenSale.currentTier();
	const treasury = await tokenSale.treasury();

	log("==========================================");
	log("✅ Setup complete!");
	log("==========================================\n");
	log(`Contract Address: ${tokenSale.address}`);
	log(`Treasury: ${treasury}`);
	log(
		`Current Tier: ${currentTier === 0 ? "PrivateSale" : currentTier === 1 ? "PublicSale" : "Closed"}`,
	);
	log(`Contract Frozen: ${frozen ? "✅ Yes" : "❌ No"}`);
	log(`\nPrivate Sale:`);
	log(
		`  Allocation Cap: ${ethers.utils.formatUnits(privateTier.allocationCap, 18)} tokens`,
	);
	log(
		`  Purchase Limit: ${ethers.utils.formatUnits(privateTier.purchaseLimit, 18)} tokens per user`,
	);
	log(`\nPublic Sale:`);
	log(
		`  Allocation Cap: ${ethers.utils.formatUnits(publicTier.allocationCap, 18)} tokens`,
	);
	log(
		`  Purchase Limit: ${ethers.utils.formatUnits(publicTier.purchaseLimit, 18)} tokens per user`,
	);
	log("\n==========================================\n");

	if (!frozen) {
		throw new Error(
			"⚠️  WARNING: Contract is not frozen! Setup may have failed.",
		);
	}
};

module.exports.tags = ["Setup", "Config"];
// For non-test deployments we rely on MockUSDC/MockUSDT/MockSOL mock tokens (deployed via MockTokens tag).
// The legacy MockERC20 deployment is kept only for unit tests and is not required here.
//
// CRITICAL - TOKEN REUSE POLICY:
// - Mock tokens (MockUSDC, MockUSDT, MockSOL, MockERC20) are NEVER redeployed
// - They use skipIfAlreadyDeployed: true, ensuring they are always reused
// - Even when TokenSale contract is updated/redeployed, mock tokens remain the same
// - This ensures stable token addresses across deployments
// - To force redeploy tokens, use: npx hardhat deploy --tags MockTokens --reset
module.exports.dependencies = ["TokenSale", "MockTokens"];
