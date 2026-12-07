const fs = require("fs");
const path = require("path");
const {
	validateAddress,
	processAddresses,
	generateMerkleTree,
} = require("./merkle-utils");

/**
 * Generate Merkle trees and proofs for both whitelist and coupon addresses
 *
 * Usage: node scripts/generate-merkle-roots.js <whitelist-file> <coupon-file> [output-dir]
 *
 * Input files can be:
 * - JSON array of addresses: ["0x...", "0x..."]
 * - JSON object with addresses array: { addresses: ["0x..."] }
 * - CSV file with addresses (one per line or comma-separated)
 *
 * Output: JSON files with merkleRoot and proofs for both whitelist and coupons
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
				"Invalid JSON format. Expected array or object with addresses array"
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

function main() {
	const args = process.argv.slice(2);

	if (args.length < 2) {
		console.error(
			"Usage: node generate-merkle-roots.js <whitelist-file> <coupon-file> [output-dir]"
		);
		console.error("");
		console.error("Input file formats supported:");
		console.error('  - JSON array: ["0x...", "0x..."]');
		console.error('  - JSON object: { "addresses": ["0x..."] }');
		console.error("  - CSV: addresses separated by commas or newlines");
		console.error("");
		console.error("Example:");
		console.error(
			"  node scripts/generate-merkle-roots.js data/whitelist.json data/coupons.json data/"
		);
		process.exit(1);
	}

	const whitelistFile = args[0];
	const couponFile = args[1];
	const outputDir = args[2] || path.dirname(whitelistFile) || ".";

	// Ensure output directory exists
	if (!fs.existsSync(outputDir)) {
		fs.mkdirSync(outputDir, { recursive: true });
	}

	if (!fs.existsSync(whitelistFile)) {
		console.error(`Error: Whitelist file not found: ${whitelistFile}`);
		process.exit(1);
	}

	if (!fs.existsSync(couponFile)) {
		console.error(`Error: Coupon file not found: ${couponFile}`);
		process.exit(1);
	}

	try {
		// Generate whitelist Merkle tree
		console.log(`\n=== Generating Whitelist Merkle Tree ===`);
		console.log(`Loading addresses from: ${whitelistFile}`);
		const whitelistAddresses = loadAddresses(whitelistFile);
		console.log(
			`Found ${whitelistAddresses.length} unique whitelist addresses`
		);

		console.log("Generating Merkle tree...");
		const whitelistResult = generateMerkleTree(whitelistAddresses);

		const whitelistOutput = {
			merkleRoot: whitelistResult.merkleRoot,
			merkleRootHex: whitelistResult.merkleRoot,
			totalAddresses: whitelistResult.totalAddresses,
			proofs: whitelistResult.proofs,
		};

		const whitelistOutputFile = path.join(outputDir, "whitelist-merkle.json");
		fs.writeFileSync(
			whitelistOutputFile,
			JSON.stringify(whitelistOutput, null, 2)
		);
		console.log(`✓ Whitelist Merkle tree generated!`);
		console.log(`  Merkle Root: ${whitelistResult.merkleRoot}`);
		console.log(`  Output saved to: ${whitelistOutputFile}`);

		// Generate coupon Merkle tree
		console.log(`\n=== Generating Coupon Merkle Tree ===`);
		console.log(`Loading addresses from: ${couponFile}`);
		const couponAddresses = loadAddresses(couponFile);
		console.log(`Found ${couponAddresses.length} unique coupon addresses`);

		console.log("Generating Merkle tree...");
		const couponResult = generateMerkleTree(couponAddresses);

		const couponOutput = {
			merkleRoot: couponResult.merkleRoot,
			merkleRootHex: couponResult.merkleRoot,
			totalAddresses: couponResult.totalAddresses,
			proofs: couponResult.proofs,
		};

		const couponOutputFile = path.join(outputDir, "coupon-merkle.json");
		fs.writeFileSync(couponOutputFile, JSON.stringify(couponOutput, null, 2));
		console.log(`✓ Coupon Merkle tree generated!`);
		console.log(`  Merkle Root: ${couponResult.merkleRoot}`);
		console.log(`  Output saved to: ${couponOutputFile}`);

		// Summary
		console.log(`\n=== Summary ===`);
		console.log(`Whitelist Root: ${whitelistResult.merkleRoot}`);
		console.log(`Coupon Root:    ${couponResult.merkleRoot}`);
		console.log(`\nTo use in contract, call:`);
		console.log(
			`  setMerkleRoots("${whitelistResult.merkleRoot}", "${couponResult.merkleRoot}")`
		);
	} catch (error) {
		console.error(`Error: ${error.message}`);
		process.exit(1);
	}
}

if (require.main === module) {
	main();
}

module.exports = { loadAddresses, generateMerkleTree };
