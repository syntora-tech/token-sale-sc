const { ethers } = require("hardhat");

/**
 * Deploy MockERC20 contract for unit tests (hardhat network only).
 * This avoids deploying MockERC20 on real testnets/mainnet, while keeping
 * the Test tag working for the Jest/Mocha test suite.
 *
 * CRITICAL - TOKEN REUSE POLICY:
 * - Token is NEVER redeployed if it already exists (skipIfAlreadyDeployed: true)
 * - Existing token is ALWAYS reused, even when running tests multiple times
 * - To force redeploy, use --reset flag: npx hardhat deploy --tags MockERC20 --reset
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

	// Only run on the hardhat in-memory network for tests
	if (network.name !== "hardhat") {
		return;
	}

	log("\n==========================================");
	log(`Deploying MockERC20 for tests on ${network.name}`);
	log("==========================================\n");

	// CRITICAL: skipIfAlreadyDeployed is ALWAYS true for mock tokens
	// This ensures tokens are NEVER redeployed, only reused
	const mockERC20 = await deploy("MockERC20", {
		contract: "MockERC20",
		from: deployer,
		args: ["Test Token", "TEST", ethers.utils.parseUnits("1000000", 18)],
		log: true,
		waitConfirmations: 1,
		deterministicDeployment: false,
		skipIfAlreadyDeployed: true, // NEVER redeploy - always reuse existing token
	});

	if (!mockERC20.newlyDeployed) {
		log(
			`✅ MockERC20 already deployed - REUSING existing token at: ${mockERC20.address}`,
		);
		log(
			`   ⚠️  Token will NOT be redeployed even if TokenSale contract is updated`,
		);
		return mockERC20.address;
	}

	log(`\n✅ MockERC20 deployed successfully!`);
	log(`   Address: ${mockERC20.address}`);
	log(`   Transaction: ${mockERC20.transactionHash}`);
	log(`   Block: ${mockERC20.receipt.blockNumber}`);

	log("\n==========================================\n");

	const MockERC20_6Decimals = await deploy("MockERC20_6Decimals", {
		contract: "MockERC20_6Decimals",
		from: deployer,
		args: ["Test Token", "TEST", ethers.utils.parseUnits("1000000", 18)],
		log: true,
		waitConfirmations: 1,
		deterministicDeployment: false,
		skipIfAlreadyDeployed: true, // NEVER redeploy - always reuse existing token
	});

	return {
		mockERC20: mockERC20.address,
		mockERC20_6Decimals: MockERC20_6Decimals.address,
	};
};

module.exports.tags = ["MockERC20", "Test"];
module.exports.dependencies = [];
