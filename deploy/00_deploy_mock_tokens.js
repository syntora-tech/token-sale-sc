const { ethers } = require("hardhat");
const fs = require("fs");
const path = require("path");

/**
 * Deploy mock ERC20 tokens based on config file:
 * - For dev network: deploys tokens from paymentTokens.eth (MockUSDC, MockUSDT)
 * - For dev2 network: deploys tokens from paymentTokens.hype (none, only native token)
 * - Tokens are determined from config/testnet.json paymentTokens structure
 *
 * CRITICAL - TOKEN REUSE POLICY:
 * - Tokens are NEVER redeployed if they already exist (skipIfAlreadyDeployed: true)
 * - Existing tokens are ALWAYS reused, even when deploying new TokenSale contracts
 * - This ensures token addresses remain stable across deployments
 * - To force redeploy tokens, use --reset flag: npx hardhat deploy --tags MockTokens --reset
 * - Uses the generic MockERC20 contract implementation
 * - Only runs on dev/dev2 networks (not mainnet)
 */
module.exports = async ({
	getNamedAccounts,
	deployments,
	network,
	getUnnamedAccounts,
}) => {
	const { deploy, log } = deployments;
	const namedAccounts = await getNamedAccounts().catch(() => ({}));
	const deployer = namedAccounts.deployer || (await getUnnamedAccounts())[0];
	const networkName = network.name == "hardhat" ? "dev" : network.name;
	// Only run on dev/dev2/hardhat networks
	if (networkName !== "dev" && networkName !== "dev2") {
		log(`\n⚠️  Mock token deployment skipped on ${networkName}.`);
		log("   This script only runs on 'dev' or 'dev2' networks.\n");
		return;
	}

	log("\n==========================================");
	log(`Deploying mock ERC20 tokens on ${networkName}`);
	log("==========================================\n");

	// Load config file
	let config = null;
	const configFile =
		process.env.CONFIG_FILE ||
		path.join(__dirname, "..", "config", "testnet.json");

	if (fs.existsSync(configFile)) {
		try {
			const configContent = fs.readFileSync(configFile, "utf-8");
			config = JSON.parse(configContent);
			log(`📋 Loaded configuration from: ${configFile}`);
		} catch (error) {
			log(`⚠️  Failed to load config file: ${error.message}`);
		}
	}

	if (!config || !config.paymentTokens) {
		log(
			`⚠️  No paymentTokens found in config. Deploying default tokens (MockUSDC, MockUSDT).`,
		);
		config = {
			paymentTokens: {
				eth: [
					{ address: "MockUSDC", name: "USD Coin", symbol: "USDC" },
					{ address: "MockUSDT", name: "Tether USD", symbol: "USDT" },
				],
			},
		};
	}

	// Determine which payment token group to use based on network
	let paymentTokenGroup = null;
	if (networkName === "dev") {
		paymentTokenGroup = config.paymentTokens.eth;
		log(`📋 Using paymentTokens.eth for dev network`);
	} else if (networkName === "dev2") {
		paymentTokenGroup = config.paymentTokens.hype;
		log(`📋 Using paymentTokens.hype for dev2 network`);
	}

	if (!paymentTokenGroup || !Array.isArray(paymentTokenGroup)) {
		log(
			`⚠️  No payment tokens found for ${networkName}. Skipping token deployment.\n`,
		);
		return;
	}

	// Extract ERC20 tokens (exclude native token with address 0x0000...)
	const tokensToDeploy = paymentTokenGroup.filter(
		(token) =>
			token.address &&
			token.address !== "0x0000000000000000000000000000000000000000" &&
			token.address.toLowerCase() !==
				ethers.constants.AddressZero.toLowerCase() &&
			typeof token.address === "string",
	);

	if (tokensToDeploy.length === 0) {
		log(
			`ℹ️  No ERC20 tokens to deploy for ${networkName} (only native token configured).\n`,
		);
		return;
	}

	log(`📋 Found ${tokensToDeploy.length} token(s) to deploy:\n`);
	tokensToDeploy.forEach((token) => {
		log(`   - ${token.name || token.address} (${token.symbol || "N/A"})`);
	});
	log("");

	const initialSupply = ethers.utils.parseUnits("1000000000", 18); // 1,000,000,000 tokens

	// Helper to deploy a single mock token
	async function deployMockToken(name, symbol, deploymentKey, decimals) {
		// CRITICAL: skipIfAlreadyDeployed is ALWAYS true for mock tokens
		// This ensures tokens are NEVER redeployed, only reused
		// Even if TokenSale contract is updated/redeployed, tokens remain the same
		console.log("decimals", decimals);
		const result = await deploy(deploymentKey, {
			contract: decimals == 6 ? "MockERC20_6Decimals" : "MockERC20",
			from: deployer,
			args: [name, symbol, initialSupply],
			log: true,
			waitConfirmations: network.live ? 3 : 1,
			deterministicDeployment: false,
			skipIfAlreadyDeployed: true, // NEVER redeploy - always reuse existing tokens
		});

		if (result.newlyDeployed) {
			log(`\n✅ ${deploymentKey} deployed successfully!`);
			log(`   Address: ${result.address}`);
			log(`   Transaction: ${result.transactionHash}`);
			log(`   Block: ${result.receipt.blockNumber}\n`);
		} else {
			log(
				`✅ ${deploymentKey} already deployed - REUSING existing token at: ${result.address}`,
			);
			log(
				`   ⚠️  Token will NOT be redeployed even if TokenSale contract is updated`,
			);
		}

		return result.address;
	}

	// Deploy tokens from config
	for (const tokenConfig of tokensToDeploy) {
		const deploymentKey = tokenConfig.address; // e.g., "MockUSDC", "MockUSDT"
		const name = tokenConfig.name || deploymentKey;
		const symbol = tokenConfig.symbol || deploymentKey.replace("Mock", "");

		await deployMockToken(name, symbol, deploymentKey, tokenConfig.decimals);
	}

	log("==========================================\n");
};

module.exports.tags = ["MockTokens", "Test"];
module.exports.dependencies = [];
