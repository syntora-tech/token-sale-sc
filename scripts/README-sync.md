# Cross-Chain Synchronization

This document describes the cross-chain purchase synchronization functionality for the TokenSaleLedger contract.

## Overview

The TokenSaleLedger contract supports purchase synchronization across multiple blockchain networks. This enables:

- Synchronizing purchases made on one network with other networks
- Reducing available purchase limits for users across all networks
- Synchronizing coupon redemptions between networks

## SYNC_ROLE

To perform synchronization, you need either `SYNC_ROLE` or `ADMIN_ROLE`.

### Granting the Role

```bash
# Grant SYNC_ROLE to an address
npx hardhat run scripts/grant-role.js --network <network>
```

Or via console:

```javascript
const SYNC_ROLE = await tokenSale.SYNC_ROLE();
await tokenSale.grantRole(SYNC_ROLE, "0xSyncManagerAddress");
```

## Synchronization Functions

### syncPurchase

Synchronizes a purchase from another network.

```solidity
function syncPurchase(address user, uint256 amount, SaleTier tier) external
```

**Parameters:**
- `user` - address of the user who made the purchase
- `amount` - token amount (with 18 decimals)
- `tier` - sale tier (0 = PrivateSale, 1 = PublicSale)

**What it does:**
- Increases `userPurchases[user][tier]`
- Increases `tierConfigs[tier].soldAmount`
- Increases `totalSold`
- Reduces the user's available purchase limit

**Checks:**
- Tier cap not exceeded
- Hard cap not exceeded
- User purchase limit not exceeded

### syncCouponRedemption

Marks that a user has redeemed their coupon on another network.

```solidity
function syncCouponRedemption(address user, SaleTier tier) external
```

**Parameters:**
- `user` - user address
- `tier` - sale tier (0 = PrivateSale, 1 = PublicSale)

**What it does:**
- Sets `isCouponRedeemed[user][tier] = true`
- Prevents coupon reuse

## Using the Synchronization Script

### 1. Data Preparation

Create a `data/sync-purchases.json` file based on the example:

```json
{
  "purchases": [
    {
      "user": "0x1234567890123456789012345678901234567890",
      "amount": "1000",
      "tier": 0
    }
  ],
  "couponRedemptions": [
    {
      "user": "0x1234567890123456789012345678901234567890",
      "tier": 0
    }
  ]
}
```

### 2. Running Synchronization

```bash
# Set the contract address
export TOKEN_SALE_ADDRESS=0xYourContractAddress

# Run the script on the target network
npx hardhat run scripts/sync-purchase.js --network avalanche

# Or with a custom data file
export SYNC_DATA_FILE=./data/custom-sync.json
npx hardhat run scripts/sync-purchase.js --network avalanche
```

## Example Workflow

### Scenario: User purchases tokens on Ethereum, need to sync with Avalanche

1. **Fetch purchase data from Ethereum:**
   ```bash
   # Use fetch-purchase-events.js to retrieve events
   npx hardhat run scripts/fetch-purchase-events.js --network ethereum
   ```

2. **Prepare data for synchronization:**
   ```json
   {
     "purchases": [
       {
         "user": "0xUserAddress",
         "amount": "5000",
         "tier": 0
       }
     ],
     "couponRedemptions": [
       {
         "user": "0xUserAddress",
         "tier": 0
       }
     ]
   }
   ```

3. **Synchronize with Avalanche:**
   ```bash
   export TOKEN_SALE_ADDRESS=0xAvalancheContractAddress
   npx hardhat run scripts/sync-purchase.js --network avalanche
   ```

4. **Verify the result:**
   ```javascript
   const userPurchase = await tokenSale.userPurchases(userAddress, 0);
   const isCouponUsed = await tokenSale.isCouponRedeemed(userAddress, 0);
   console.log(`User purchased: ${ethers.utils.formatUnits(userPurchase, 18)}`);
   console.log(`Coupon redeemed: ${isCouponUsed}`);
   ```

## Events

### PurchaseSynced

```solidity
event PurchaseSynced(address indexed user, uint256 amount, SaleTier tier);
```

Emitted when a purchase is successfully synchronized.

### CouponRedemptionSynced

```solidity
event CouponRedemptionSynced(address indexed user, SaleTier tier);
```

Emitted when a coupon redemption is successfully synchronized.

## Security

- ✅ Only `SYNC_ROLE` or `ADMIN_ROLE` can call synchronization functions
- ✅ Reentrancy protection (`nonReentrant`)
- ✅ All limits checked (tier cap, hard cap, user limit)
- ✅ Prevents double coupon redemption
- ✅ Address and amount validation

## Important Notes

1. **Synchronization does not handle payments** - payment was already processed on the original network
2. **Synchronization order matters** - sync coupons first, then purchases
3. **Check limits** - ensure caps won't be exceeded after synchronization
4. **Use batch operations** - for large numbers of syncs, consider batch processing

## Troubleshooting

### "Not sync manager or admin"
- Ensure your address has `SYNC_ROLE` or `ADMIN_ROLE`
- Check: `await tokenSale.hasRole(SYNC_ROLE, yourAddress)`

### "Tier cap exceeded"
- Check the current `soldAmount` for the tier
- You may need to increase `allocationCap`

### "User limit exceeded"
- User has already reached their purchase limit in this tier
- Check: `await tokenSale.userPurchases(userAddress, tier)`

### "Coupon already redeemed"
- Coupon has already been used on this network
- Check: `await tokenSale.isCouponRedeemed(userAddress, tier)`
