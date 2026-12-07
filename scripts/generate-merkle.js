const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");
const {
	processAddresses,
	generateMerkleTree,
	generateMerkleTreeWithAmounts,
	validateAddress,
} = require("./merkle-utils");

/**
 * Generate Merkle tree and proofs for addresses (whitelist, coupon, or any list)
 *
 * Usage: node scripts/generate-merkle.js <input-file> [output-file] [type]
 *
 * Input file can be:
 * - JSON array of addresses: ["0x...", "0x..."]
 * - JSON object with addresses array: { addresses: ["0x..."] }
 * - CSV file with addresses (one per line or comma-separated)
 *
 * Output: JSON file with merkleRoot and proofs object mapping addresses to their proofs
 *
 * Examples:
 *   node scripts/generate-merkle.js whitelist.json
 *   node scripts/generate-merkle.js coupon.json coupon-merkle.json coupon
 *   node scripts/generate-merkle.js addresses.json output.json whitelist
 */

function loadAddresses(inputFile) {
	const content = fs.readFileSync(inputFile, "utf-8").trim();
	let addresses = [];

	// Try to parse as JSON first
	try {
		const json = JSON.parse(content);
		if (Array.isArray(json)) {
			addresses = json;
		} else if (json.addresses && Array.isArray(json.addresses)) {
			addresses = json.addresses;
		} else {
			throw new Error(
				"Invalid JSON format. Expected array or object with addresses array",
			);
		}
	} catch (jsonError) {
		// Not JSON, try CSV
		const lines = content.split("\n");
		for (const line of lines) {
			const items = line
				.split(",")
				.map((item) => item.trim())
				.filter((item) => item);
			addresses.push(...items);
		}
	}

	if (addresses.length === 0) {
		throw new Error("No addresses found in input file");
	}

	return processAddresses(addresses);
}

/**
 * Load coupon entries (address + amount) from JSON file
 * Supports formats:
 * - Object mapping: { "0x...": "2000000000000000000000", ... }
 * - Array of objects: [{ "address": "0x...", "amount": "2000000000000000000000" }, ...]
 * @param {string} inputFile - Path to JSON file
 * @returns {Array<{address: string, amount: string}>} Array of {address, amount} objects
 */
function loadCouponEntries(inputFile) {
	const content = fs.readFileSync(inputFile, "utf-8").trim();
	let entries = [];

	try {
		const json = JSON.parse(content);

		if (Array.isArray(json)) {
			// Array format: [{ address: "...", amount: "..." }, ...]
			entries = json.map((entry) => {
				if (typeof entry === "string") {
					// Legacy format: just addresses, use default amount (1000 tokens = 1000 * 10^18)
					return {
						address: validateAddress(entry),
						amount: ethers.utils.parseUnits("1000", 18).toString(),
					};
				} else if (entry.address && entry.amount) {
					return {
						address: validateAddress(entry.address),
						amount: ethers.BigNumber.from(entry.amount).toString(),
					};
				} else {
					throw new Error(`Invalid entry format: ${JSON.stringify(entry)}`);
				}
			});
		} else if (typeof json === "object") {
			// Object format: { "0x...": "2000000000000000000000", ... }
			entries = Object.entries(json).map(([address, amount]) => {
				if (typeof amount === "string" || typeof amount === "number") {
					return {
						address: validateAddress(address),
						amount: ethers.BigNumber.from(amount).toString(),
					};
				} else {
					throw new Error(`Invalid amount format for ${address}: ${amount}`);
				}
			});
		} else {
			throw new Error("Invalid JSON format. Expected array or object");
		}
	} catch (error) {
		throw new Error(`Failed to parse coupon file: ${error.message}`);
	}

	if (entries.length === 0) {
		throw new Error("No coupon entries found in input file");
	}

	// Deduplicate by address (keep first occurrence)
	const seen = new Set();
	const uniqueEntries = [];
	for (const entry of entries) {
		if (!seen.has(entry.address.toLowerCase())) {
			seen.add(entry.address.toLowerCase());
			uniqueEntries.push(entry);
		}
	}

	if (uniqueEntries.length !== entries.length) {
		console.log(
			`Warning: Removed ${entries.length - uniqueEntries.length} duplicate addresses`,
		);
	}

	return uniqueEntries;
}

function getDefaultOutputFile(inputFile, type) {
	const dir = path.dirname(inputFile);
	const baseName = path.basename(inputFile, path.extname(inputFile));
	const typeSuffix = type ? `-${type}` : "";
	return path.join(dir, `${baseName}${typeSuffix}-merkle.json`);
}

function main() {
	const args = process.argv.slice(2);

	if (args.length < 1) {
		console.error(
			"Usage: node generate-merkle.js <input-file> [output-file] [type]",
		);
		console.error("");
		console.error("Arguments:");
		console.error("  input-file   - File containing addresses");
		console.error("  output-file  - (Optional) Output file path");
		console.error(
			"  type         - (Optional) Type label (whitelist, coupon, etc.)",
		);
		console.error("");
		console.error("Input file formats supported:");
		console.error('  - JSON array: ["0x...", "0x..."]');
		console.error('  - JSON object: { "addresses": ["0x..."] }');
		console.error("  - CSV: addresses separated by commas or newlines");
		console.error("");
		console.error("Examples:");
		console.error("  node scripts/generate-merkle.js whitelist.json");
		console.error(
			"  node scripts/generate-merkle.js coupon.json coupon-merkle.json coupon",
		);
		process.exit(1);
	}

	const inputFile = args[0];
	const outputFile = args[1] || getDefaultOutputFile(inputFile, args[2]);
	const type = args[2] || "merkle";

	if (!fs.existsSync(inputFile)) {
		console.error(`Error: Input file not found: ${inputFile}`);
		process.exit(1);
	}

	try {
		const isCoupon = type === "coupon" || type.toLowerCase().includes("coupon");

		if (isCoupon) {
			console.log(`Loading coupon entries from: ${inputFile}`);
			const entries = loadCouponEntries(inputFile);
			console.log(`Found ${entries.length} unique coupon entries`);

			console.log("Generating Merkle tree with amounts...");
			const result = generateMerkleTreeWithAmounts(entries);

			const output = {
				merkleRoot: result.merkleRoot,
				merkleRootHex: result.merkleRoot,
				totalAddresses: result.totalAddresses,
				proofs: result.proofs, // This now contains {proof: [...], amount: "..."} for each address
			};

			fs.writeFileSync(outputFile, JSON.stringify(output, null, 2));
			console.log(`\n✓ Coupon Merkle tree generated successfully!`);
			console.log(`  Type: ${type}`);
			console.log(`  Merkle Root: ${result.merkleRoot}`);
			console.log(`  Total Addresses: ${result.totalAddresses}`);
			console.log(`  Output saved to: ${outputFile}`);
			console.log(`\nTo use in contract, call:`);
			console.log(`  setMerkleRoots(whitelistRoot, couponRoot)`);
			console.log(`  (Use this root as coupon root)`);
		} else {
			console.log(`Loading addresses from: ${inputFile}`);
			const addresses = loadAddresses(inputFile);
			console.log(`Found ${addresses.length} unique addresses`);

			console.log("Generating Merkle tree...");
			const result = generateMerkleTree(addresses);

			const output = {
				merkleRoot: result.merkleRoot,
				merkleRootHex: result.merkleRoot,
				totalAddresses: result.totalAddresses,
				proofs: result.proofs,
			};

			fs.writeFileSync(outputFile, JSON.stringify(output, null, 2));
			console.log(`\n✓ Merkle tree generated successfully!`);
			console.log(`  Type: ${type}`);
			console.log(`  Merkle Root: ${result.merkleRoot}`);
			console.log(`  Total Addresses: ${result.totalAddresses}`);
			console.log(`  Output saved to: ${outputFile}`);
			console.log(`\nTo use in contract, call:`);
			console.log(`  setMerkleRoots(whitelistRoot, couponRoot)`);
			console.log(
				`  (Use this root as ${type === "whitelist" ? "whitelist" : "the appropriate"} root)`,
			);
		}
	} catch (error) {
		console.error(`Error: ${error.message}`);
		process.exit(1);
	}
}

if (require.main === module) {
	main();
}

module.exports = {
	loadAddresses,
	loadCouponEntries,
	generateMerkleTree,
	generateMerkleTreeWithAmounts,
};
