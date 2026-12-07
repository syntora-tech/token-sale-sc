const { ethers } = require("hardhat");
const fs = require("fs");
const path = require("path");

// Constants
const STANDARD_DECIMALS = 18; // Standard number of decimals for ERC20 tokens

/**
 * Distribute MockERC20 tokens to addresses from a config file
 *
 * This script only runs on testnet networks (not mainnet).
 *
 * Usage:
 *   npx hardhat run scripts/distribute-mock-tokens.js --network <testnet>
 *
 * Config file: config/token-distribution.json
 *
 * Config format:
 * {
 *   "tokenAddress": "MockERC20",  // or actual address
 *   "amountPerAddress": "1000",   // amount in tokens (STANDARD_DECIMALS)
 *   "addresses": [
 *     "0x...",
 *     "0x..."
 *   ]
 * }
 */

async function main() {
	const { network, deployments } = require("hardhat");
	const { get } = deployments;

	// Only run on testnet networks
	const isMainnet =
		network.live &&
		!network.name.includes("test") &&
		!network.name.includes("dev") &&
		network.name !== "hardhat" &&
		network.name !== "localhost";

	if (isMainnet) {
		console.error("❌ This script only runs on testnet networks!");
		console.error(
			"   For security, token distribution is disabled on mainnet."
		);
		process.exit(1);
	}

	console.log("\n==========================================");
	console.log(`Distributing MockERC20 tokens on ${network.name}`);
	console.log("==========================================\n");

	// Load distribution config
	const configFile =
		process.env.DISTRIBUTION_CONFIG ||
		path.join(__dirname, "..", "config", "token-distribution.json");

	if (!fs.existsSync(configFile)) {
		console.error(`❌ Config file not found: ${configFile}`);
		console.error(
			"   Create config/token-distribution.json or set DISTRIBUTION_CONFIG env var"
		);
		process.exit(1);
	}

	let config;
	try {
		const configContent = fs.readFileSync(configFile, "utf-8");
		config = JSON.parse(configContent);
		console.log(`📋 Loaded config from: ${configFile}`);
	} catch (error) {
		console.error(`❌ Failed to load config: ${error.message}`);
		process.exit(1);
	}

	// Get token address
	let tokenAddress = config.tokenAddress || "MockERC20";
	if (
		tokenAddress === "MockERC20" ||
		tokenAddress.toLowerCase() === "mockerc20"
	) {
		try {
			const mockERC20Deployment = await get("MockERC20");
			tokenAddress = mockERC20Deployment.address;
			console.log(`📦 Using deployed MockERC20 at: ${tokenAddress}`);
		} catch (error) {
			// Try to deploy MockERC20 if not found
			console.log("📦 MockERC20 not found. Deploying...");
			try {
				const { deploy } = deployments;
				const [deployer] = await ethers.getSigners();
				const mockERC20 = await deploy("MockERC20", {
					contract: "MockERC20",
					from: deployer.address,
					args: [
						"Test Token",
						"TEST",
						ethers.utils.parseUnits("1000000", STANDARD_DECIMALS),
					],
					log: false,
				});
				tokenAddress = mockERC20.address;
				console.log(`✅ Deployed MockERC20 at: ${tokenAddress}`);
			} catch (deployError) {
				console.error("❌ Failed to deploy MockERC20:");
				console.error(`   ${deployError.message}`);
				console.error("\n   Deploy it manually:");
				console.error(
					"   npx hardhat deploy --tags MockERC20 --network " + network.name
				);
				process.exit(1);
			}
		}
	} else if (!ethers.utils.isAddress(tokenAddress)) {
		console.error(`❌ Invalid token address: ${tokenAddress}`);
		process.exit(1);
	}

	// Get addresses - can be from config or loaded from data files
	let addresses = config.addresses || [];

	// If config specifies to load from data files
	if (config.loadFromDataFiles) {
		const { loadAddresses } = require("./generate-merkle");
		const dataDir = path.join(__dirname, "..", "data");
		const loadFromFiles = config.loadFromDataFiles;
		const loadWhitelist =
			loadFromFiles === true ||
			(Array.isArray(loadFromFiles) && loadFromFiles.includes("whitelist"));
		const loadCoupon =
			loadFromFiles === true ||
			(Array.isArray(loadFromFiles) && loadFromFiles.includes("coupon"));

		if (loadWhitelist) {
			const whitelistFile = path.join(dataDir, "whitelist.json");
			if (fs.existsSync(whitelistFile)) {
				try {
					const whitelistAddrs = loadAddresses(whitelistFile);
					addresses = [...new Set([...addresses, ...whitelistAddrs])]; // Merge and deduplicate
					console.log(
						`📋 Loaded ${whitelistAddrs.length} addresses from whitelist.json`
					);
				} catch (error) {
					console.error(`⚠️  Failed to load whitelist: ${error.message}`);
				}
			}
		}

		if (loadCoupon) {
			const couponFile = path.join(dataDir, "coupon.json");
			if (fs.existsSync(couponFile)) {
				try {
					const couponAddrs = loadAddresses(couponFile);
					addresses = [...new Set([...addresses, ...couponAddrs])]; // Merge and deduplicate
					console.log(
						`📋 Loaded ${couponAddrs.length} addresses from coupon.json`
					);
				} catch (error) {
					console.error(`⚠️  Failed to load coupon: ${error.message}`);
				}
			}
		}
	}

	if (!Array.isArray(addresses) || addresses.length === 0) {
		console.error("❌ No addresses found in config file");
		console.error(
			"   Set 'addresses' array or enable 'loadFromDataFiles' in config"
		);
		process.exit(1);
	}

	const amountPerAddress = config.amountPerAddress || "1000";
	const amount = ethers.utils.parseUnits(amountPerAddress, STANDARD_DECIMALS);

	console.log(`\n📊 Distribution Summary:`);
	console.log(`   Token: ${tokenAddress}`);
	console.log(
		`   Amount per address: ${ethers.utils.formatUnits(amount, STANDARD_DECIMALS)} tokens`
	);
	console.log(`   Total addresses: ${addresses.length}`);
	console.log(
		`   Total tokens needed: ${ethers.utils.formatUnits(amount.mul(addresses.length), STANDARD_DECIMALS)} tokens\n`
	);

	// Get signers
	const [deployer] = await ethers.getSigners();
	console.log(`Deployer: ${deployer.address}`);

	// Get token contract
	let token;
	if (tokenAddress === ethers.constants.AddressZero) {
		throw new Error("Cannot distribute native token - use ERC20 token address");
	}

	try {
		const MockERC20 = await ethers.getContractFactory("MockERC20");
		token = MockERC20.attach(tokenAddress);
		// Verify it's a valid ERC20 by checking if balanceOf exists
		await token.balanceOf(deployer.address);
	} catch (error) {
		// Try as generic ERC20 if MockERC20 interface doesn't work
		const ERC20ABI = [
			"function balanceOf(address) view returns (uint256)",
			"function transfer(address, uint256) returns (bool)",
			"function mint(address, uint256)",
		];
		token = new ethers.Contract(tokenAddress, ERC20ABI, deployer);
		try {
			await token.balanceOf(deployer.address);
		} catch (err) {
			console.error(`❌ Invalid token contract at ${tokenAddress}`);
			console.error(`   Error: ${err.message}`);
			process.exit(1);
		}
	}

	// Check deployer balance
	const deployerBalance = await token.balanceOf(deployer.address);
	const totalNeeded = amount.mul(addresses.length);

	console.log(
		`\n💰 Deployer balance: ${ethers.utils.formatUnits(deployerBalance, STANDARD_DECIMALS)} tokens`
	);
	console.log(
		`   Required: ${ethers.utils.formatUnits(totalNeeded, STANDARD_DECIMALS)} tokens`
	);

	if (deployerBalance.lt(totalNeeded)) {
		console.log(
			`\n⚠️  Insufficient balance. Attempting to mint additional tokens...`
		);
		const shortfall = totalNeeded.sub(deployerBalance);
		try {
			// Check if mint function exists (MockERC20 has it)
			if (token.mint) {
				const mintTx = await token.mint(deployer.address, shortfall);
				await mintTx.wait();
				console.log(
					`✅ Minted ${ethers.utils.formatUnits(shortfall, STANDARD_DECIMALS)} tokens`
				);
			} else {
				console.error(
					`❌ Insufficient balance and token doesn't support minting`
				);
				console.error(
					`   Deployer has: ${ethers.utils.formatUnits(deployerBalance, STANDARD_DECIMALS)} tokens`
				);
				console.error(
					`   Needs: ${ethers.utils.formatUnits(totalNeeded, STANDARD_DECIMALS)} tokens`
				);
				console.error(
					`   Shortfall: ${ethers.utils.formatUnits(shortfall, STANDARD_DECIMALS)} tokens`
				);
				process.exit(1);
			}
		} catch (error) {
			console.error(`❌ Failed to mint tokens: ${error.message}`);
			console.error(
				`   Ensure deployer has sufficient balance or token supports minting`
			);
			process.exit(1);
		}
	}

	// Validate addresses
	const validAddresses = [];
	const invalidAddresses = [];

	for (const addr of addresses) {
		try {
			const validAddr = ethers.utils.getAddress(addr);
			validAddresses.push(validAddr);
		} catch (error) {
			invalidAddresses.push(addr);
		}
	}

	if (invalidAddresses.length > 0) {
		console.log(`\n⚠️  Found ${invalidAddresses.length} invalid addresses:`);
		invalidAddresses.forEach((addr) => console.log(`   - ${addr}`));
	}

	if (validAddresses.length === 0) {
		console.error("\n❌ No valid addresses to distribute to");
		process.exit(1);
	}

	console.log(
		`\n📤 Distributing tokens to ${validAddresses.length} addresses...\n`
	);

	// Distribute tokens
	let successCount = 0;
	let failCount = 0;

	for (let i = 0; i < validAddresses.length; i++) {
		const address = validAddresses[i];
		try {
			const tx = await token.transfer(address, amount);
			await tx.wait();
			successCount++;
			console.log(
				`✅ [${i + 1}/${validAddresses.length}] Sent ${ethers.utils.formatUnits(amount, STANDARD_DECIMALS)} tokens to ${address}`
			);
		} catch (error) {
			failCount++;
			console.error(
				`❌ [${i + 1}/${validAddresses.length}] Failed to send to ${address}: ${error.message}`
			);
		}
	}

	console.log("\n==========================================");
	console.log("✅ Distribution complete!");
	console.log("==========================================");
	console.log(`   Successful: ${successCount}`);
	console.log(`   Failed: ${failCount}`);
	console.log(`   Total: ${validAddresses.length}\n`);
}

main()
	.then(() => process.exit(0))
	.catch((error) => {
		console.error(error);
		process.exit(1);
	});
