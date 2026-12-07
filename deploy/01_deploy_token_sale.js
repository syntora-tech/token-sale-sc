const { ethers } = require("hardhat");

/**
 * Deploy TokenSaleLedger contract using hardhat-deploy
 *
 * Environment variables:
 * - TREASURY_ADDRESS: Address to receive payments (defaults to deployer)
 * - SYNC_MANAGER_ADDRESS: Address to receive SYNC_ROLE for cross-chain sync (defaults to deployer)
 * - TOTAL_HARD_CAP: Total hard cap in tokens with 18 decimals (default: 1000000)
 */
module.exports = async ({
	getNamedAccounts,
	deployments,
	network,
	getUnnamedAccounts,
}) => {
	const { deploy, log, get } = deployments;
	const namedAccounts = await getNamedAccounts().catch(() => ({}));
	const deployer = namedAccounts.deployer || (await getUnnamedAccounts())[0];

	log("\n==========================================");
	log(`Deploying TokenSaleLedger on ${network.name}`);
	log("==========================================\n");

	log(`Deployer: ${deployer}`);

	// Load config file if provided
	const fs = require("fs");
	const path = require("path");
	let config = null;
	const configFile = process.env.CONFIG_FILE;
	if (configFile && fs.existsSync(configFile)) {
		try {
			const configContent = fs.readFileSync(configFile, "utf-8");
			config = JSON.parse(configContent);
		} catch (error) {
			// Ignore config errors in deploy script
		}
	} else {
		// Try to auto-detect config based on network
		const isMainnet =
			network.live &&
			!network.name.includes("test") &&
			!network.name.includes("dev") &&
			network.name !== "hardhat" &&
			network.name !== "localhost";

		const defaultConfigFile = isMainnet
			? path.join(__dirname, "..", "config", "mainnet.json")
			: path.join(__dirname, "..", "config", "testnet.json");

		if (fs.existsSync(defaultConfigFile)) {
			try {
				const configContent = fs.readFileSync(defaultConfigFile, "utf-8");
				config = JSON.parse(configContent);
			} catch (error) {
				// Ignore config errors
			}
		}
	}

	// Get configuration from environment, config file, or use defaults
	let treasury = process.env.TREASURY_ADDRESS;
	if (!treasury && config && config.treasury && config.treasury.address) {
		treasury = config.treasury.address;
	}
	if (!treasury) {
		const unnamedAccounts = await getUnnamedAccounts();
		treasury = unnamedAccounts?.[1] || deployer;
	}

	let syncManager = process.env.SYNC_MANAGER_ADDRESS;
	if (
		!syncManager &&
		config &&
		config.syncManager &&
		config.syncManager.address
	) {
		syncManager = config.syncManager.address;
	}
	if (!syncManager) {
		syncManager = deployer;
	}

	const totalHardCapStr =
		process.env.TOTAL_HARD_CAP || (config && config.totalHardCap);
	const totalHardCap = totalHardCapStr
		? ethers.utils.parseUnits(totalHardCapStr, 18)
		: ethers.utils.parseUnits("2000000", 18); // Default 2M tokens for tests

	// Validate treasury address
	if (!ethers.utils.isAddress(treasury)) {
		throw new Error(`Invalid treasury address: ${treasury}`);
	}

	// Validate sync manager address
	if (!ethers.utils.isAddress(syncManager)) {
		throw new Error(`Invalid sync manager address: ${syncManager}`);
	}

	if (treasury === deployer && network.live) {
		log(
			"⚠️  WARNING: Using deployer as treasury. Set TREASURY_ADDRESS in .env for production!",
		);
	}

	if (syncManager === deployer && network.live) {
		log(
			"⚠️  WARNING: Using deployer as sync manager. Set SYNC_MANAGER_ADDRESS in .env for production!",
		);
	}

	log(`Treasury: ${treasury}`);
	log(`Sync Manager: ${syncManager}`);
	log(`Total Hard Cap: ${ethers.utils.formatUnits(totalHardCap, 18)} tokens`);

	// Deploy contract using hardhat-deploy
	// NOTE: TokenSale contract may be redeployed if code changes (skipIfAlreadyDeployed: false)
	// However, mock tokens (MockUSDC, MockUSDT, MockSOL) are NEVER redeployed - they are always reused
	const tokenSale = await deploy("TokenSaleLedger", {
		contract: "TokenSaleLedger",
		from: deployer,
		args: [treasury, totalHardCap, syncManager],
		log: true,
		waitConfirmations: network.live ? 5 : 1,
		deterministicDeployment: false,
		skipIfAlreadyDeployed: false, // TokenSale may be redeployed if contract code changes
	});

	if (!tokenSale.newlyDeployed) {
		log(`✅ TokenSaleLedger already deployed at: ${tokenSale.address}`);
		return tokenSale.address;
	}

	log(`\n✅ TokenSaleLedger deployed successfully!`);
	log(`   Address: ${tokenSale.address}`);
	log(`   Transaction: ${tokenSale.transactionHash}`);
	log(`   Block: ${tokenSale.receipt.blockNumber}`);

	// Verify on block explorer if on a live network
	if (network.live && process.env.ETHERSCAN_API_KEY) {
		log("\n⏳ Waiting for block confirmations before verification...");
		await new Promise((resolve) => setTimeout(resolve, 30000)); // Wait 30 seconds

		try {
			await hre.run("verify:verify", {
				address: tokenSale.address,
				constructorArguments: [treasury, totalHardCap, syncManager],
			});
			log("✅ Contract verified on block explorer");
		} catch (error) {
			log(`⚠️  Verification failed: ${error.message}`);
			log("   You can verify manually later using:");
			log(
				`   npx hardhat verify --network ${network.name} ${tokenSale.address} ${treasury} ${totalHardCap.toString()} ${syncManager}`,
			);
		}
	}

	log("\n==========================================\n");
	log("📝 Next step: Run setup script to configure parameters");
	log("   npx hardhat deploy --tags Setup --network " + network.name);
	log("\n==========================================\n");

	return tokenSale.address;
};

module.exports.tags = ["TokenSale", "TokenSaleLedger"];
module.exports.dependencies = [];
