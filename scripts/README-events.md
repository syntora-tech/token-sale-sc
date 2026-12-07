# Purchase Event Fetcher

This script fetches purchase events from the TokenSaleLedger contract and generates SQL insert statements.

## Usage

```bash
# Use default config (config/event-fetch.json)
npm run fetch:events

# Or specify custom config file
node scripts/fetch-purchase-events.js config/custom-event-fetch.json
```

## Configuration

Create or edit `config/event-fetch.json`:

```json
{
	"rpcUrl": "https://gateway.tenderly.co/public/sepolia",
	"contractAddress": "0xF8D914974f146007d2F56A518D788adD38353f8c",
	"fromBlock": 0,
	"toBlock": "latest",
	"database": {
		"tableName": "token_purchases",
		"columns": {
			"address": "user_address",
			"totalAmount": "total_amount",
			"purchaseCount": "purchase_count"
		}
	}
}
```

### Configuration Fields

- **rpcUrl** (required): RPC endpoint URL to connect to the blockchain
- **contractAddress** (required): Address of the TokenSaleLedger contract
- **fromBlock** (required): Starting block number to fetch events from (0 = from contract deployment)
- **toBlock** (optional): Ending block number ("latest" = current block, or specific block number)
- **database** (optional): Database configuration for SQL generation
  - **tableName**: Name of the database table (default: "token_purchases")
  - **columns**: Column name mappings
    - **address**: Column name for user address (default: "user_address")
    - **totalAmount**: Column name for total amount (default: "total_amount")
    - **purchaseCount**: Column name for purchase count (default: "purchase_count")

## Events Tracked

The script fetches and aggregates the following events:

1. **TokensPurchased**: Regular token purchases
   - `event TokensPurchased(address indexed user, uint256 amount, address indexed token, uint256 price, uint8 tier)`

2. **TokensPurchasedWithCoupon**: Token purchases with coupon discount
   - `event TokensPurchasedWithCoupon(address indexed user, uint256 amount, address indexed token, uint256 price, uint8 tier)`

## Output

The script generates two files in the `data/` directory:

1. **purchase-events.sql**: SQL INSERT statements for database import
   ```sql
   INSERT INTO token_purchases (user_address, total_amount, purchase_count) 
   VALUES ('0x...', '1000000000000000000000', 5);
   ```

2. **purchase-events.json**: JSON data with all aggregated purchases
   ```json
   {
     "generated": "2024-01-01T00:00:00.000Z",
     "fromBlock": 0,
     "toBlock": 12345678,
     "totalEvents": 150,
     "uniqueAddresses": 50,
     "purchases": [
       {
         "address": "0x...",
         "totalAmount": "1000000000000000000000",
         "purchaseCount": 5
       }
     ]
   }
   ```

## Features

- ✅ Fetches events from specified block range
- ✅ Aggregates multiple purchases per address
- ✅ Sums total token amounts per address
- ✅ Counts number of purchases per address
- ✅ Generates SQL INSERT statements
- ✅ Provides summary statistics
- ✅ Shows top 10 purchasers

## Example Output

```
==========================================
Token Purchase Event Fetcher
==========================================

🔗 Connecting to RPC: https://gateway.tenderly.co/public/sepolia
   Current block: 12345678

📡 Fetching TokensPurchased events...
   Found 120 TokensPurchased events
📡 Fetching TokensPurchasedWithCoupon events...
   Found 30 TokensPurchasedWithCoupon events

📊 Aggregating purchases by address...
   Aggregated 50 unique addresses

==========================================
Summary
==========================================

Total Events: 150
Unique Addresses: 50
Total Tokens: 5000000.0

Top 10 Purchasers:

  1. 0x1234...
     Amount: 100000.0 tokens
     Purchases: 5

✅ SQL file generated: data/purchase-events.sql
✅ JSON file generated: data/purchase-events.json
```

## Database Schema

The generated SQL assumes a table with the following structure:

```sql
CREATE TABLE token_purchases (
    user_address VARCHAR(42) PRIMARY KEY,
    total_amount VARCHAR(78) NOT NULL,  -- Store as string to handle large numbers
    purchase_count INT NOT NULL
);
```

Note: `total_amount` is stored as a string because token amounts can exceed JavaScript's safe integer limit. Convert to your database's big integer type if needed.

