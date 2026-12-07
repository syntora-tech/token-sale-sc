# Address Lists for Merkle Proof Generation

This folder contains address lists used for generating Merkle roots and proofs.

## Files

- **`whitelist.json`** - Array of addresses eligible for the whitelist/private sale
- **`coupon.json`** - Object mapping addresses to coupon token amounts (in wei with 18 decimals)
- **`test_tokens.json`** - Array of addresses that receive test tokens during distribution

## Format

### Whitelist Format

`whitelist.json` uses JSON array format:

```json
[
  "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
  "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
  ...
]
```

### Coupon Format

`coupon.json` uses object mapping format with amounts (in wei, 18 decimals):

```json
{
  "0x70997970C51812dc3A010C7d01b50e0d17dc79C8": "2000000000000000000000",
  "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC": "5000000000000000000000",
  ...
}
```

**Amount Format:**

- Amounts are stored as strings in wei (18 decimals)
- Example: `"2000000000000000000000"` = 2000 tokens (2000 \* 10^18)
- Example: `"1000000000000000000000"` = 1000 tokens (1000 \* 10^18)

**Alternative Format (also supported):**

```json
[
	{
		"address": "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
		"amount": "2000000000000000000000"
	},
	{
		"address": "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
		"amount": "5000000000000000000000"
	}
]
```

**Legacy Format (still supported, uses default 1000 tokens):**

```json
[
	"0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
	"0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC"
]
```

## Usage

### Generate Merkle roots and proofs:

```bash
# Generate whitelist Merkle tree
node scripts/generate-merkle.js data/whitelist.json data/whitelist-merkle.json whitelist

# Generate coupon Merkle tree
node scripts/generate-merkle.js data/coupon.json data/coupon-merkle.json coupon
```

### Or use the npm scripts:

```bash
npm run merkle -- data/whitelist.json data/whitelist-merkle.json whitelist
npm run merkle -- data/coupon.json data/coupon-merkle.json coupon
```

## Notes

- Addresses should be in checksummed format (mixed case)
- Duplicate addresses will be automatically removed
- The coupon list should be a subset of the whitelist (addresses with coupons must also be whitelisted)
- **Coupon amounts** are stored in wei format (amount \* 10^18) as strings
- Each address can have a different coupon allocation amount
- Update these files with your actual addresses and amounts before generating Merkle roots for production

## Automatic Usage in Deployment

**For non-mainnet networks** (hardhat, localhost, testnets), the deployment script (`02_setup_token_sale.js`) will automatically:

- Generate Merkle roots from `whitelist.json` and `coupon.json` if `MERKLE_ROOT_WHITELIST` and `MERKLE_ROOT_COUPON` are not set in environment variables
- **Automatically generate and update** `whitelist-merkle.json` and `coupon-merkle.json` files with roots and proofs
- Use the generated roots during contract setup

**For mainnet networks**, you must:

- Set `MERKLE_ROOT_WHITELIST` and `MERKLE_ROOT_COUPON` in your `.env` file
- Generate the roots manually using the scripts above
- The deployment script will NOT auto-generate roots on mainnet for security

This allows easy testing and development while ensuring production deployments require explicit Merkle root configuration.

## Token Distribution

The `test_tokens.json` file is used by the token distribution script (`03_distribute_tokens.js`) to determine which addresses receive test tokens (MockUSDC, MockUSDT, MockSOL). This file takes priority over whitelist/coupon files when loading addresses for distribution.
