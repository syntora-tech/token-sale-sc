# Deployment Scripts

This directory contains deployment scripts for the TokenSaleLedger contract using hardhat-deploy.

## Scripts

### 1. `01_deploy_token_sale.js`

Deploys the TokenSaleLedger contract.

**Required Environment Variables:**

- `TREASURY_ADDRESS` - Address to receive payments (defaults to deployer if not set)
- `TOTAL_HARD_CAP` - Total hard cap in tokens (defaults to 1,000,000 if not set)

**Usage:**

```bash
# Deploy only
npm run deploy:token-sale -- --network dev

# Or use hardhat deploy directly
npx hardhat deploy --tags TokenSale --network dev
```

### 2. `02_setup_token_sale.js`

Configures all contract parameters and freezes the configuration.

**Required Environment Variables:**

#### Tier Configuration

- `PRIVATE_SALE_START_TIME` - Unix timestamp or relative time (e.g., "+1h", "+1d") (default: now + 1 hour)
- `PRIVATE_SALE_END_TIME` - Unix timestamp or relative time (default: now + 1 day)
- `PRIVATE_SALE_ALLOCATION_CAP` - Token amount (default: 500000)
- `PRIVATE_SALE_COUPON_ALLOCATION` - Token amount (default: 100000)
- `PRIVATE_SALE_PURCHASE_LIMIT` - Token amount per user (default: 50000)

- `PUBLIC_SALE_START_TIME` - Unix timestamp or relative time (default: PRIVATE_SALE_END_TIME)
- `PUBLIC_SALE_END_TIME` - Unix timestamp or relative time (default: PRIVATE_SALE_END_TIME + 7 days)
- `PUBLIC_SALE_ALLOCATION_CAP` - Token amount (default: 500000)
- `PUBLIC_SALE_PURCHASE_LIMIT` - Token amount per user (default: 100000)

#### Payment Configuration

- `PAYMENT_TOKEN_ADDRESS` - ERC20 token address (use "0x0000000000000000000000000000000000000000" for native token, default: native)
- `PRIVATE_SALE_DEFAULT_PRICE` - Price per token (default: 0.1)
- `PRIVATE_SALE_COUPON_PRICE` - Price per token with coupon (default: 0.05)
- `PUBLIC_SALE_DEFAULT_PRICE` - Price per token (default: 0.15)

#### Merkle Roots

- `MERKLE_ROOT_WHITELIST` - Merkle root for whitelist (⚠️ **REQUIRED** - must be set before freezing)
- `MERKLE_ROOT_COUPON` - Merkle root for coupons (⚠️ **REQUIRED** - must be set before freezing)

**Usage:**

```bash
# Setup only (after deployment)
npm run setup:token-sale -- --network dev

# Or use hardhat deploy directly
npx hardhat deploy --tags Setup --network dev
```

## Full Deployment Workflow

### Step 1: Prepare Address Lists

Ensure `data/whitelist.json` and `data/coupon.json` contain your addresses.

**Note**: Merkle roots are automatically generated during deployment (Step 3) for non-mainnet networks. For mainnet, generate them manually first.

### Step 2: Set Environment Variables

Create or update `.env` file:

```bash
# Deployment
TREASURY_ADDRESS=0x...
TOTAL_HARD_CAP=2000000

# Tier Configuration
PRIVATE_SALE_START_TIME=+1h
PRIVATE_SALE_END_TIME=+7d
PRIVATE_SALE_ALLOCATION_CAP=1000000
PRIVATE_SALE_COUPON_ALLOCATION=200000
PRIVATE_SALE_PURCHASE_LIMIT=100000

PUBLIC_SALE_START_TIME=+7d
PUBLIC_SALE_END_TIME=+14d
PUBLIC_SALE_ALLOCATION_CAP=1000000
PUBLIC_SALE_PURCHASE_LIMIT=200000

# Payment Configuration
PAYMENT_TOKEN_ADDRESS=0x0000000000000000000000000000000000000000  # Native token
PRIVATE_SALE_DEFAULT_PRICE=0.1
PRIVATE_SALE_COUPON_PRICE=0.05
PUBLIC_SALE_DEFAULT_PRICE=0.15

# Merkle Roots (from Step 1)
MERKLE_ROOT_WHITELIST=0x...
MERKLE_ROOT_COUPON=0x...
```

### Step 3: Deploy and Setup

```bash
# Deploy and setup in one command
npm run deploy:full -- --network dev

# Or separately:
npm run deploy:token-sale -- --network dev
npm run setup:token-sale -- --network dev
```

### Step 4: Distribute Test Tokens (Testnet Only)

For testnet deployments, distribute mock tokens (MockUSDC, MockUSDT, MockSOL) to addresses in `data/test_tokens.json`:

```bash
# Distribute tokens to addresses from data/test_tokens.json
npm run distribute:tokens -- --network <testnet>

# Or use hardhat deploy directly
npx hardhat deploy --tags Test,Distribute --network <testnet>

# To re-distribute (force):
npx hardhat deploy --tags Test,Distribute --network <testnet> --reset
```

**Configuration:**

- Uses `config/token-distribution.json` for settings
- Automatically loads addresses from `data/test_tokens.json` (preferred) or falls back to `data/whitelist.json` + `data/coupon.json`
- Distributes MockUSDC, MockUSDT, and MockSOL by default (configured in `token-distribution.json`)
- Automatically mints tokens if needed
- **Only runs on testnet networks** (skipped on mainnet for safety)

**Important:** The script tracks distribution state to avoid re-distributing:
- State is saved in `deployments/<network>/.distribution-state.json`
- If tokens were already distributed, the script will skip them automatically
- To force re-distribution, use `--reset` flag or delete `.distribution-state.json`

**Configuration File:**

- `tokenAddresses` - Array of token deployment names (e.g., `["MockUSDC", "MockUSDT", "MockSOL"]`)
- `amountPerAddress` - Amount to send per address per token (default: 1000000000 tokens)
- `sources` - Address sources: `["test_tokens"]` (default) or `["whitelist", "coupon"]`

## Time Format

The setup script supports multiple time formats:

1. **Current Time**: `now` - Sets to current timestamp
2. **Unix Timestamp**: `1704067200` - Absolute time
3. **Relative Time**:
   - `+1h` - 1 hour from base time
   - `+1d` - 1 day from base time
   - `+7d` - 7 days from base time
   - `+30m` - 30 minutes from base time
   - `-1h` - 1 hour before base time

**Important:** For tier end times, relative times are calculated from the **start time**, not current time.

**Example:**
```json
{
  "privateSale": {
    "startTime": "now",      // Current time when script runs
    "endTime": "+365d"       // 1 year from startTime (not from now)
  }
}
```

## Important Notes

⚠️ **Before freezing:**

- Ensure `MERKLE_ROOT_WHITELIST` and `MERKLE_ROOT_COUPON` are set correctly
- Verify all tier configurations are correct
- Once frozen, configuration cannot be changed
- The setup script includes validation and will throw errors if configuration is invalid

⚠️ **After deployment:**

- The contract starts in `SaleTier.Closed` state
- Use `manualChangeTier(0)` to start Private Sale
- Or wait for `PRIVATE_SALE_START_TIME` and call `manualChangeTier(0)`

⚠️ **Error Handling:**

- The setup script validates all inputs before making transactions
- If setup fails, the contract will not be frozen, allowing you to fix and retry
- Check transaction logs for detailed error messages

## Verification

After deployment, verify the setup:

```bash
npx hardhat console --network dev
```

```javascript
const TokenSaleLedger = await ethers.getContractFactory("TokenSaleLedger");
const tokenSale = TokenSaleLedger.attach("DEPLOYED_ADDRESS");

// Check if frozen
await tokenSale.isFrozen();

// Check tier configs
await tokenSale.tierConfigs(0); // Private Sale
await tokenSale.tierConfigs(1); // Public Sale

// Check Merkle roots
await tokenSale.merkleRootWhitelist();
await tokenSale.merkleRootCoupon();
```

## Cross-Chain Synchronization

For multi-chain deployments (e.g., dev + dev2), use the automatic synchronizer to keep purchase data in sync across chains.

### Quick Start

```bash
# Update config with deployed contract addresses
npm run sync:config

# Start synchronizer (runs continuously)
npm run sync
```

### Configuration

Edit `synchronizer/config.json`:

```json
{
  "syncInterval": 30,      // Check for new events every 30 seconds
  "confirmations": 3,      // Wait for 3 block confirmations
  "batchSize": 10         // Process 10 events at a time
}
```

### Requirements

1. Set `PRIVATE_KEY_OWNER_DEV` in `.env`
2. Ensure the address has `SYNC_ROLE` on both contracts:

```bash
# Grant SYNC_ROLE
npx hardhat run scripts/grant-sync-role.js --network dev
npx hardhat run scripts/grant-sync-role.js --network dev2
```

### Production Deployment

For production, run synchronizer as a service:

```bash
# Using PM2
pm2 start synchronizer/sync.js --name "token-sale-sync"
pm2 logs token-sale-sync

# Or using systemd (see synchronizer/README.md)
```

See [synchronizer/README.md](synchronizer/README.md) for detailed documentation.
