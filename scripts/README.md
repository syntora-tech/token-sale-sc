# Merkle Tree Generation Scripts

This directory contains scripts for generating Merkle trees and proofs for the TokenSale contract.

## Scripts

### `generate-merkle.js` (Recommended)

Unified script to generate Merkle tree and proofs for any address list (whitelist, coupon, or any other list).

**Usage:**
```bash
node scripts/generate-merkle.js <input-file> [output-file] [type]
```

**Arguments:**
- `input-file` - File containing addresses (required)
- `output-file` - Output file path (optional, auto-generated if not provided)
- `type` - Type label like "whitelist", "coupon", etc. (optional, used for output filename)

**Input formats:**
- JSON array: `["0x...", "0x..."]`
- JSON object: `{ "addresses": ["0x..."] }`
- CSV: addresses separated by commas or newlines

**Output:**
- JSON file with `merkleRoot` and `proofs` object mapping addresses to their Merkle proofs

**Examples:**
```bash
# Basic usage (auto-generates output filename)
node scripts/generate-merkle.js data/whitelist.json

# Specify output file
node scripts/generate-merkle.js data/whitelist.json data/whitelist-merkle.json

# With type label (affects default output filename)
node scripts/generate-merkle.js data/coupons.json data/coupon-merkle.json coupon
```

### `generate-merkle-roots.js`

Generates Merkle trees and proofs for both whitelist and coupon addresses in one command.

**Usage:**
```bash
node scripts/generate-merkle-roots.js <whitelist-file> <coupon-file> [output-dir]
```

**Input formats:**
Same as other scripts.

**Output:**
- Two JSON files: `whitelist-merkle.json` and `coupon-merkle.json` in the output directory

**Example:**
```bash
node scripts/generate-merkle-roots.js data/whitelist.json data/coupons.json data/
```

## Using npm scripts

You can also use the npm scripts:

```bash
# Generate Merkle tree (unified script)
npm run merkle <input-file> [output-file] [type]

# Legacy aliases (use the unified script)
npm run merkle:whitelist <input-file> [output-file] whitelist
npm run merkle:coupon <input-file> [output-file] coupon

# Generate both whitelist and coupon Merkle trees at once
npm run merkle:both <whitelist-file> <coupon-file> [output-dir]
```


## Output Format

Both scripts generate JSON files with the following structure:

```json
{
  "merkleRoot": "0x...",
  "merkleRootHex": "0x...",
  "totalAddresses": 100,
  "proofs": {
    "0x1234...": ["0x...", "0x..."],
    "0x5678...": ["0x...", "0x..."]
  }
}
```

## Contract Integration

After generating the Merkle tree:

1. Use the `merkleRoot` value to call the contract's admin function:
   ```solidity
   setMerkleRoots(whitelistMerkleRoot, couponMerkleRoot)
   ```

2. Use the `proofs[address]` array in the frontend when calling purchase functions:
   - `buyPrivate(amount, token, whitelistProofs[userAddress])`
   - `buyPrivateWithCoupon(amount, token, whitelistProofs[userAddress], couponProofs[userAddress])`
   - `buyPublic(amount, token)` - no proof needed

## Using in Tests

All Merkle tree functions are exported from `merkle-utils.js` and can be used in tests:

```javascript
const {
    validateAddress,
    processAddresses,
    createLeaves,
    createMerkleTree,
    getMerkleRoot,
    generateProofs,
    generateMerkleTree,
    verifyProof
} = require('./scripts/merkle-utils');

// Complete generation (convenience)
const result = generateMerkleTree(addresses);
const { merkleRoot, proofs } = result;

// Or separate operations
const tree = createMerkleTree(addresses);
const root = getMerkleRoot(tree);
const proofs = generateProofs(tree, addresses);

// Verify a proof
const isValid = verifyProof(root, proof, address);
```

See the examples in the "Using in Tests" section below for detailed usage.

## Notes

- Addresses are automatically validated and normalized (checksummed)
- Duplicate addresses are automatically removed
- The Merkle tree uses the same hash function as the contract: `keccak256(abi.encodePacked(address))`
- The scripts use `ethers.utils.solidityKeccak256(['address'], [addr])` to match Solidity's `keccak256(abi.encodePacked(address))` behavior
- All functions are exported from `merkle-utils.js` for reuse in tests
- Root creation and proof generation are separated for flexibility



