const { ethers } = require("hardhat");
const fs = require("fs");
const path = require("path");
const { processAddresses } = require("../scripts/merkle-utils");

/**
 * Distribute ERC20 tokens to addresses from test_tokens.json (or whitelist/coupon lists)
 *
 * This script only runs on testnet networks (not mainnet).
 * It distributes tokens to addresses from data/test_tokens.json (preferred) or data/whitelist.json + data/coupon.json
 *
 * IMPORTANT: This script tracks distribution state to avoid re-distributing tokens.
 * - Distribution state is saved in deployments/<network>/.distribution-state.json
 * - If tokens were already distributed, the script will skip them
 * - To re-distribute, use --reset flag or delete .distribution-state.json
 *
 * Usage:
 *   npx hardhat deploy --tags Test,Distribute --network <testnet>
 *   npm run distribute:tokens
 *
 *   # To re-distribute (force):
 *   npx hardhat deploy --tags Test,Distribute --network <testnet> --reset
 *
 * Configuration:
 * - Set CONFIG_FILE=config/token-distribution.json to use custom config
 * - Or it will auto-detect config/token-distribution.json
 *
 * Configuration file options:
 * - tokenAddresses: Array of token deployment names (e.g., ["MockUSDC", "MockUSDT", "MockSOL"])
 * - amountPerAddress: Amount to send per address per token (default: 1000000000 tokens)
 * - sources: Address sources array (default: ["test_tokens"])
 *
 * The script will:
 * 1. Check if distribution was already done (skip if yes)
 * 2. Load addresses from data/test_tokens.json (preferred) or data/whitelist.json + data/coupon.json
 * 3. Remove duplicates
 * 4. For each configured token:
 *    - Resolve token address from deployment name or use provided address
 *    - Check deployer balance
 *    - Mint tokens if needed (if token supports minting)
 *    - Distribute tokens to all addresses
 *    - Save distribution state
 */
module.exports = async ({
	getNamedAccounts,
	deployments,
	network,
	getUnnamedAccounts,
}) => {
	const { log, get } = deployments;
	const namedAccounts = await getNamedAccounts().catch(() => ({}));
	const deployer = namedAccounts.deployer || (await getUnnamedAccounts())[0];

	// Only run on dev network
	if (network.name !== "dev") {
		log(`\n⚠️  Token distribution script skipped on ${network.name}.`);
		log("   This script only runs on 'dev' network.\n");
		return;
	}

	log("\n==========================================");
	log(`Distributing tokens on ${network.name}`);
	log("==========================================\n");

	// Check if distribution already completed
	const distributionStateFile = path.join(
		__dirname,
		"..",
		"deployments",
		network.name,
		".distribution-state.json",
	);

	let distributionState = {};
	if (fs.existsSync(distributionStateFile)) {
		try {
			distributionState = JSON.parse(
				fs.readFileSync(distributionStateFile, "utf-8"),
			);
		} catch (error) {
			log(`⚠️  Failed to load distribution state: ${error.message}`);
		}
	}

	// Load config file
	let config = null;
	const configFile =
		process.env.CONFIG_FILE ||
		path.join(__dirname, "..", "config", "token-distribution.json");

	if (fs.existsSync(configFile)) {
		try {
			const configContent = fs.readFileSync(configFile, "utf-8");
			config = JSON.parse(configContent);
			log(`📋 Loaded configuration from: ${configFile}`);
		} catch (error) {
			log(`⚠️  Failed to load config file: ${error.message}`);
		}
	}

	// Resolve list of token addresses/names based on network
	let tokenEntries = [];

	// ENV takes precedence: TOKEN_ADDRESSES as comma-separated list, or single TOKEN_ADDRESS
	if (process.env.TOKEN_ADDRESSES) {
		tokenEntries = process.env.TOKEN_ADDRESSES.split(",")
			.map((t) => t.trim())
			.filter(Boolean);
	} else if (process.env.TOKEN_ADDRESS) {
		tokenEntries = [process.env.TOKEN_ADDRESS.trim()];
	} else if (config && config.paymentTokens) {
		// Use paymentTokens from config based on network
		// dev -> paymentTokens.eth, dev2 -> paymentTokens.hype
		let paymentTokenGroup = null;
		if (network.name === "dev") {
			paymentTokenGroup = config.paymentTokens.eth;
		} else if (network.name === "dev2") {
			paymentTokenGroup = config.paymentTokens.hype;
		}

		if (paymentTokenGroup && Array.isArray(paymentTokenGroup)) {
			// Extract token addresses from paymentTokens array
			tokenEntries = paymentTokenGroup
				.map((token) => token.address)
				.filter((addr) => addr && addr !== ethers.constants.AddressZero);
		}
	} else if (config) {
		// Fallback to old format
		if (
			Array.isArray(config.tokenAddresses) &&
			config.tokenAddresses.length > 0
		) {
			tokenEntries = config.tokenAddresses;
		} else if (config.tokenAddress) {
			tokenEntries = [config.tokenAddress];
		}
	}

	if (tokenEntries.length === 0) {
		throw new Error(
			`Token addresses not specified for ${network.name}. Set TOKEN_ADDRESSES/TOKEN_ADDRESS env vars or provide paymentTokens in config file.`,
		);
	}

	const deployerAddress =
		typeof deployer === "string" ? deployer : deployer.address;

	// Get amount per address (default: 500000 tokens)
	const amountPerAddressStr =
		process.env.AMOUNT_PER_ADDRESS ||
		(config && config.amountPerAddress) ||
		"500000";
	const amountPerAddress = ethers.utils.parseUnits(amountPerAddressStr, 18);

	// Collect addresses
	let addresses = [];

	// Load from data files if enabled
	const loadFromDataFiles = config && config.loadFromDataFiles !== false;
	const sources = config && config.sources ? config.sources : ["test_tokens"];

	if (loadFromDataFiles) {
		const dataDir = path.join(__dirname, "..", "data");
		// Priority: test_tokens.json if it exists, otherwise fall back to whitelist/coupon
		const testTokensFile = path.join(dataDir, "test_tokens.json");
		if (fs.existsSync(testTokensFile)) {
			try {
				const testTokensContent = fs.readFileSync(testTokensFile, "utf-8");
				const testTokensAddrs = JSON.parse(testTokensContent);
				if (Array.isArray(testTokensAddrs)) {
					addresses.push(...testTokensAddrs);
					log(
						`📝 Loaded ${testTokensAddrs.length} addresses from test_tokens.json`,
					);
				}
			} catch (error) {
				log(`⚠️  Failed to load test_tokens.json: ${error.message}`);
			}
		} else {
			// Fallback to whitelist/coupon if test_tokens.json doesn't exist
			if (sources.includes("whitelist")) {
				const whitelistFile = path.join(dataDir, "whitelist.json");
				if (fs.existsSync(whitelistFile)) {
					try {
						const whitelistContent = fs.readFileSync(whitelistFile, "utf-8");
						const whitelistAddrs = JSON.parse(whitelistContent);
						if (Array.isArray(whitelistAddrs)) {
							addresses.push(...whitelistAddrs);
							log(
								`📝 Loaded ${whitelistAddrs.length} addresses from whitelist.json`,
							);
						}
					} catch (error) {
						log(`⚠️  Failed to load whitelist.json: ${error.message}`);
					}
				}
			}

			if (sources.includes("coupon")) {
				const couponFile = path.join(dataDir, "coupon.json");
				if (fs.existsSync(couponFile)) {
					try {
						const couponContent = fs.readFileSync(couponFile, "utf-8");
						const couponAddrs = JSON.parse(couponContent);
						if (Array.isArray(couponAddrs)) {
							addresses.push(...couponAddrs);
							log(`📝 Loaded ${couponAddrs.length} addresses from coupon.json`);
						}
					} catch (error) {
						log(`⚠️  Failed to load coupon.json: ${error.message}`);
					}
				}
			}
		}
	}

	// Add addresses from config
	if (config && config.addresses && Array.isArray(config.addresses)) {
		addresses.push(...config.addresses);
		if (config.addresses.length > 0) {
			log(`📝 Added ${config.addresses.length} addresses from config file`);
		}
	}

	// Remove duplicates and validate
	const uniqueAddresses = [
		...new Set(addresses.map((addr) => addr.toLowerCase())),
	];
	const validAddresses = [];

	for (const addr of uniqueAddresses) {
		try {
			const checksummed = ethers.utils.getAddress(addr);
			validAddresses.push(checksummed);
		} catch (error) {
			log(`⚠️  Skipping invalid address: ${addr}`);
		}
	}

	if (validAddresses.length === 0) {
		throw new Error("No valid addresses found to distribute tokens to.");
	}

	log(`\n📋 Total unique addresses: ${validAddresses.length}`);
	log(
		`💰 Amount per address: ${ethers.utils.formatUnits(
			amountPerAddress,
			18,
		)} tokens (per token)\n`,
	);

	// Distribute for each token
	for (const entry of tokenEntries) {
		let tokenAddress = entry;

		// If it's not a valid address, try to resolve as a deployment name
		if (!ethers.utils.isAddress(tokenAddress)) {
			try {
				const deployment = await get(tokenAddress);
				tokenAddress = deployment.address;
				log(
					`\n📦 Resolved token '${entry}' to deployed address: ${tokenAddress}`,
				);
			} catch (error) {
				throw new Error(
					`Invalid token entry '${entry}': not an address and no deployment found with this name.`,
				);
			}
		}

		// Check if already distributed and find addresses that still need tokens
		const stateKey = `${entry}_${tokenAddress}`;
		let addressesToDistribute = validAddresses;
		let previouslyDistributed = [];

		if (distributionState[stateKey]) {
			const previousState = distributionState[stateKey];
			previouslyDistributed = previousState.distributedAddresses || [];

			// Find addresses that weren't distributed yet
			const distributedSet = new Set(
				previouslyDistributed.map((addr) => addr.toLowerCase()),
			);
			addressesToDistribute = validAddresses.filter(
				(addr) => !distributedSet.has(addr.toLowerCase()),
			);

			if (addressesToDistribute.length === 0) {
				log(
					`\n⏭️  Token '${entry}' (${tokenAddress}) already distributed to all addresses`,
				);
				log(`   Distributed at: ${previousState.timestamp}`);
				log(`   Total addresses: ${previousState.addressCount}`);
				log(`   Amount per address: ${previousState.amountPerAddress}`);
				log(
					`\n   All ${validAddresses.length} addresses already have tokens.\n`,
				);
				continue;
			}

			log(`\n📋 Token '${entry}' (${tokenAddress}) partially distributed`);
			log(
				`   Previously distributed: ${previouslyDistributed.length} addresses`,
			);
			log(
				`   New addresses to distribute: ${addressesToDistribute.length} addresses`,
			);
			log(`   Continuing distribution to new addresses...\n`);
		}

		log(`\n==========================================`);
		log(`Token: ${entry} (${tokenAddress})`);
		log(`==========================================\n`);

		// Get token contract
		const MockERC20 = await ethers.getContractFactory("MockERC20");
		const token = MockERC20.attach(tokenAddress);

		// Verify token exists by checking balance & detect mint support
		let hasMint = false;
		let deployerBalance;
		try {
			deployerBalance = await token.balanceOf(deployerAddress);
			log(`✅ Token contract loaded`);
			log(`   Deployer: ${deployerAddress}`);
			log(
				`   Deployer balance: ${ethers.utils.formatUnits(deployerBalance, 18)} tokens`,
			);

			// Check if mint function exists by trying to encode the call
			try {
				const mintInterface = new ethers.utils.Interface([
					"function mint(address to, uint256 amount) external",
				]);
				mintInterface.encodeFunctionData("mint", [deployerAddress, 0]);
				hasMint = true;
				log(`✅ Token supports minting`);
			} catch (error) {
				log(
					`⚠️  Token may not support minting. Will check balance before distribution.`,
				);
			}
		} catch (error) {
			throw new Error(
				`Failed to connect to token at ${tokenAddress}: ${error.message}`,
			);
		}

		const totalNeeded = amountPerAddress.mul(addressesToDistribute.length);

		if (deployerBalance.lt(totalNeeded)) {
			// Try to mint if possible
			if (hasMint) {
				try {
					const shortfall = totalNeeded.sub(deployerBalance);
					log(
						`💸 Minting ${ethers.utils.formatUnits(
							shortfall,
							18,
						)} tokens to deployer for token '${entry}'...`,
					);
					const mintTx = await token.mint(deployerAddress, shortfall);
					await mintTx.wait();
					log(`✅ Tokens minted successfully\n`);
				} catch (error) {
					throw new Error(
						`Failed to mint tokens for '${entry}'. Deployer has ${ethers.utils.formatUnits(
							deployerBalance,
							18,
						)} tokens, but needs ${ethers.utils.formatUnits(
							totalNeeded,
							18,
						)} tokens. Error: ${error.message}`,
					);
				}
			} else {
				throw new Error(
					`Insufficient balance for '${entry}'. Deployer has ${ethers.utils.formatUnits(
						deployerBalance,
						18,
					)} tokens, but needs ${ethers.utils.formatUnits(
						totalNeeded,
						18,
					)} tokens. Token does not support minting.`,
				);
			}
		} else {
			log(
				`✅ Deployer has sufficient balance for '${entry}': ${ethers.utils.formatUnits(
					deployerBalance,
					18,
				)} tokens\n`,
			);
		}

		// Distribute tokens
		log(`🚀 Starting token distribution for '${entry}'...\n`);
		let successCount = 0;
		let failCount = 0;
		const successfullyDistributed = []; // Track addresses that received tokens

		for (let i = 0; i < addressesToDistribute.length; i++) {
			const address = addressesToDistribute[i];
			try {
				const tx = await token.transfer(address, amountPerAddress);
				await tx.wait();
				successCount++;
				successfullyDistributed.push(address);
				if ((i + 1) % 10 === 0 || i === addressesToDistribute.length - 1) {
					log(
						`  ✅ Distributed to ${i + 1}/${addressesToDistribute.length} addresses for '${entry}'...`,
					);
				}
			} catch (error) {
				failCount++;
				log(
					`  ❌ Failed to send to ${address} for '${entry}': ${error.message}`,
				);
			}
		}

		log("\n------------------------------------------");
		log(`✅ Token distribution complete for '${entry}'`);
		log("------------------------------------------\n");
		log(`Successfully distributed: ${successCount} addresses`);
		if (failCount > 0) {
			log(`Failed: ${failCount} addresses`);
		}
		log(
			`Total tokens distributed this run: ${ethers.utils.formatUnits(
				amountPerAddress.mul(successCount),
				18,
			)}\n`,
		);

		// Save distribution state
		// Merge with previously distributed addresses
		const allDistributedAddresses = [
			...previouslyDistributed,
			...successfullyDistributed,
		];

		distributionState[stateKey] = {
			timestamp: new Date().toISOString(),
			network: network.name,
			tokenName: entry,
			tokenAddress: tokenAddress,
			addressCount: allDistributedAddresses.length,
			distributedAddresses: allDistributedAddresses, // Track which addresses received tokens
			newAddressesDistributed: successCount, // Count of new addresses distributed this run
			failedCount: failCount,
			amountPerAddress: ethers.utils.formatUnits(amountPerAddress, 18),
			totalDistributed: ethers.utils.formatUnits(
				amountPerAddress.mul(allDistributedAddresses.length),
				18,
			),
		};

		try {
			// Ensure directory exists before writing
			const distributionDir = path.dirname(distributionStateFile);
			if (!fs.existsSync(distributionDir)) {
				fs.mkdirSync(distributionDir, { recursive: true });
			}

			fs.writeFileSync(
				distributionStateFile,
				JSON.stringify(distributionState, null, 2),
				"utf-8",
			);
			log(`📝 Distribution state saved to ${distributionStateFile}\n`);
		} catch (error) {
			log(`⚠️  Failed to save distribution state: ${error.message}\n`);
		}
	}
};

module.exports.tags = ["Distribute", "Test"];
// Ensure mock tokens are deployed before distribution when using deployment names (MockUSDC/MockUSDT/MockSOL)
module.exports.dependencies = ["MockTokens"];
module.exports.skip = async ({ network }) => {
	// Only run on dev network
	return network.name !== "dev";
};
