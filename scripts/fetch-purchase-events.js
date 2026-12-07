const { ethers } = require("ethers");
const fs = require("fs");
const path = require("path");

// Constants
const STANDARD_DECIMALS = 18; // Standard number of decimals for ERC20 tokens and native tokens

/**
 * Fetch purchase events from TokenSaleLedger contract and generate CSV file
 *
 * This script:
 * 1. Connects to RPC endpoint (from config)
 * 2. Fetches TokensPurchased and TokensPurchasedWithCoupon events from specified block
 * 3. Extracts data for each event: tokens bought, currency, rate, transaction hash
 * 4. Generates CSV file with the extracted data
 *
 * Usage:
 *   node scripts/fetch-purchase-events.js [config-file]
 *
 * Configuration file (default: config/event-fetch.json):
 * {
 *   "rpcUrl": "https://...",
 *   "contractAddress": "0x...",
 *   "fromBlock": 0,
 *   "toBlock": "latest"
 * }
 */

// Event signatures
const TOKENS_PURCHASED_ABI = [
	"event TokensPurchased(address indexed user, uint256 amount, address indexed token, uint256 price, uint8 tier)",
];

const TOKENS_PURCHASED_WITH_COUPON_ABI = [
	"event TokensPurchasedWithCoupon(address indexed user, uint256 amount, address indexed token, uint256 price, uint8 tier)",
];

// Contract ABI for events only
const CONTRACT_ABI = [
	...TOKENS_PURCHASED_ABI,
	...TOKENS_PURCHASED_WITH_COUPON_ABI,
];

function loadConfig(configPath) {
	const defaultConfigPath = path.join(
		__dirname,
		"..",
		"config",
		"event-fetch.json"
	);
	const configFile = configPath || defaultConfigPath;

	if (!fs.existsSync(configFile)) {
		throw new Error(`Config file not found: ${configFile}`);
	}

	const configContent = fs.readFileSync(configFile, "utf-8");
	const config = JSON.parse(configContent);

	// Validate required fields
	if (!config.rpcUrl) {
		throw new Error("Config missing required field: rpcUrl");
	}
	if (!config.contractAddress) {
		throw new Error("Config missing required field: contractAddress");
	}
	if (config.fromBlock === undefined) {
		throw new Error("Config missing required field: fromBlock");
	}

	return config;
}

async function fetchEvents(provider, contractAddress, fromBlock, toBlock) {
	console.log("\n==========================================");
	console.log("Fetching Purchase Events");
	console.log("==========================================\n");
	console.log(`Contract: ${contractAddress}`);
	console.log(`From Block: ${fromBlock}`);
	console.log(`To Block: ${toBlock === "latest" ? "latest" : toBlock}\n`);

	const contract = new ethers.Contract(contractAddress, CONTRACT_ABI, provider);

	// Create event filters
	const tokensPurchasedFilter = contract.filters.TokensPurchased();
	const tokensPurchasedWithCouponFilter =
		contract.filters.TokensPurchasedWithCoupon();

	// Fetch events
	console.log("📡 Fetching TokensPurchased events...");
	const tokensPurchasedEvents = await contract.queryFilter(
		tokensPurchasedFilter,
		fromBlock,
		toBlock === "latest" ? undefined : toBlock
	);
	console.log(
		`   Found ${tokensPurchasedEvents.length} TokensPurchased events`
	);

	console.log("📡 Fetching TokensPurchasedWithCoupon events...");
	const tokensPurchasedWithCouponEvents = await contract.queryFilter(
		tokensPurchasedWithCouponFilter,
		fromBlock,
		toBlock === "latest" ? undefined : toBlock
	);
	console.log(
		`   Found ${tokensPurchasedWithCouponEvents.length} TokensPurchasedWithCoupon events\n`
	);

	// Combine all events
	const allEvents = [
		...tokensPurchasedEvents.map((e) => ({
			...e,
			eventType: "TokensPurchased",
		})),
		...tokensPurchasedWithCouponEvents.map((e) => ({
			...e,
			eventType: "TokensPurchasedWithCoupon",
		})),
	];

	// Sort by block number and transaction index
	allEvents.sort((a, b) => {
		if (a.blockNumber !== b.blockNumber) {
			return a.blockNumber - b.blockNumber;
		}
		return a.transactionIndex - b.transactionIndex;
	});

	return allEvents;
}

function processEvents(events) {
	console.log("📊 Processing events...\n");

	const processed = [];

	for (const event of events) {
		const user = event.args.user;
		const amount = event.args.amount; // tokens bought
		const token = event.args.token; // currency address
		const price = event.args.price; // rate (price per token)
		const transactionHash = event.transactionHash;

		processed.push({
			user: user,
			tokensBought: amount.toString(),
			currency: token,
			rate: price.toString(),
			transactionHash: transactionHash,
		});
	}

	console.log(`   Processed ${processed.length} events\n`);

	return processed;
}

function escapeCSVField(field) {
	// Convert to string if not already
	const str = String(field);

	// If field contains comma, quote, or newline, wrap in quotes and escape quotes
	if (str.includes(",") || str.includes('"') || str.includes("\n")) {
		return `"${str.replace(/"/g, '""')}"`;
	}

	return str;
}

function generateCSV(processedData) {
	console.log("📝 Generating CSV file...\n");

	// CSV header
	const headers = ["Tokens Bought", "Currency", "Rate", "Transaction Hash"];

	let csv = headers.map(escapeCSVField).join(",") + "\n";

	// CSV rows
	for (const item of processedData) {
		const row = [
			item.tokensBought,
			item.currency,
			item.rate,
			item.transactionHash,
		];
		csv += row.map(escapeCSVField).join(",") + "\n";
	}

	return csv;
}

async function main() {
	try {
		// Load config
		const configPath = process.argv[2];
		const config = loadConfig(configPath);

		console.log("==========================================");
		console.log("Token Purchase Event Fetcher");
		console.log("==========================================\n");
		console.log(`Config: ${configPath || "config/event-fetch.json"}\n`);

		// Connect to provider
		console.log(`🔗 Connecting to RPC: ${config.rpcUrl}`);
		const provider = new ethers.providers.JsonRpcProvider(config.rpcUrl);

		// Get current block if toBlock is "latest"
		let toBlock = config.toBlock;
		if (toBlock === "latest") {
			const currentBlock = await provider.getBlockNumber();
			toBlock = currentBlock;
			console.log(`   Current block: ${currentBlock}\n`);
		}

		// Fetch events
		const events = await fetchEvents(
			provider,
			config.contractAddress,
			config.fromBlock,
			toBlock
		);

		if (events.length === 0) {
			console.log("⚠️  No events found in the specified block range.\n");
			return;
		}

		// Process events (extract data for CSV)
		const processed = processEvents(events);

		// Display summary
		console.log("==========================================");
		console.log("Summary");
		console.log("==========================================\n");
		console.log(`Total Events: ${events.length}`);

		// Count unique addresses
		const uniqueAddresses = new Set(processed.map((item) => item.user));
		console.log(`Unique Addresses: ${uniqueAddresses.size}`);

		// Calculate total tokens
		const totalAmount = processed.reduce((sum, item) => {
			return sum + BigInt(item.tokensBought);
		}, BigInt(0));
		console.log(
			`Total Tokens: ${ethers.utils.formatUnits(totalAmount.toString(), STANDARD_DECIMALS)}`
		);
		console.log(`\nSample Events (first 5):\n`);

		// Show first 5 events as sample
		for (let i = 0; i < Math.min(5, processed.length); i++) {
			const item = processed[i];
			const tokens = ethers.utils.formatUnits(
				item.tokensBought,
				STANDARD_DECIMALS
			);
			const currencyName =
				item.currency === ethers.constants.AddressZero
					? "Native"
					: item.currency;
			const rate = ethers.utils.formatUnits(item.rate, STANDARD_DECIMALS);
			console.log(`  ${i + 1}. Transaction: ${item.transactionHash}`);
			console.log(`     Tokens: ${tokens}`);
			console.log(`     Currency: ${currencyName}`);
			console.log(`     Rate: ${rate}\n`);
		}

		// Generate CSV
		const csv = generateCSV(processed);

		// Save CSV to file
		const outputFile = path.join(
			__dirname,
			"..",
			"data",
			"purchase-events.csv"
		);
		fs.writeFileSync(outputFile, csv, "utf-8");
		console.log(`\n✅ CSV file generated: ${outputFile}`);

		// Also save JSON data for reference
		const jsonFile = path.join(__dirname, "..", "data", "purchase-events.json");
		const jsonData = {
			generated: new Date().toISOString(),
			fromBlock: config.fromBlock,
			toBlock: toBlock,
			totalEvents: events.length,
			uniqueAddresses: uniqueAddresses.size,
			events: processed,
		};
		fs.writeFileSync(jsonFile, JSON.stringify(jsonData, null, 2), "utf-8");
		console.log(`✅ JSON file generated: ${jsonFile}\n`);
	} catch (error) {
		console.error("\n❌ Error:", error.message);
		if (error.stack) {
			console.error(error.stack);
		}
		process.exit(1);
	}
}

// Run if called directly
if (require.main === module) {
	main();
}

module.exports = { fetchEvents, processEvents, generateCSV };
