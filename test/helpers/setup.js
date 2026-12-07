const { ethers } = require("hardhat");
const {
	createMerkleTree,
	getMerkleRoot,
	generateProofs,
	processAddresses,
} = require("../../scripts/merkle-utils");

/**
 * Helper function to setup Merkle trees for testing
 */
async function setupMerkleTrees(addresses) {
	const whitelistAddresses = addresses.slice(0, 3);
	const couponAddresses = addresses.slice(0, 2);

	const processedWhitelist = processAddresses(whitelistAddresses, true);
	const processedCoupon = processAddresses(couponAddresses, true);

	const whitelistTree = createMerkleTree(processedWhitelist);
	const couponTree = createMerkleTree(processedCoupon);

	const whitelistRoot = getMerkleRoot(whitelistTree);
	const couponRoot = getMerkleRoot(couponTree);

	const whitelistProofs = generateProofs(whitelistTree, processedWhitelist);
	const couponProofs = generateProofs(couponTree, processedCoupon);

	return {
		whitelistRoot,
		couponRoot,
		whitelistProofs,
		couponProofs,
		whitelistAddresses: processedWhitelist,
		couponAddresses: processedCoupon,
	};
}

/**
 * Helper to advance time in tests
 */
async function increaseTime(seconds) {
	await ethers.provider.send("evm_increaseTime", [seconds]);
	await ethers.provider.send("evm_mine", []);
}

/**
 * Helper to set block timestamp
 */
async function setTime(timestamp) {
	await ethers.provider.send("evm_setNextBlockTimestamp", [timestamp]);
	await ethers.provider.send("evm_mine", []);
}

module.exports = {
	setupMerkleTrees,
	increaseTime,
	setTime,
};

