const { ethers } = require("ethers");
const { MerkleTree } = require("merkletreejs");

/**
 * Utility functions for Merkle tree generation
 * Can be used in scripts and tests
 */

/**
 * Validate and normalize an Ethereum address
 * @param {string} address - Address to validate
 * @returns {string} Checksummed address
 */
function validateAddress(address) {
	try {
		return ethers.utils.getAddress(address);
	} catch (error) {
		throw new Error(`Invalid address: ${address}`);
	}
}

/**
 * Create leaves from addresses (keccak256(abi.encodePacked(address)))
 * @param {string[]} addresses - Array of Ethereum addresses
 * @returns {string[]} Array of leaf hashes
 */
function createLeaves(addresses) {
	return addresses.map((addr) => {
		return ethers.utils.solidityKeccak256(["address"], [addr]);
	});
}

/**
 * Create a Merkle tree from addresses
 * @param {string[]} addresses - Array of Ethereum addresses
 * @returns {MerkleTree} MerkleTree instance
 */
function createMerkleTree(addresses) {
	const leaves = createLeaves(addresses);
	return new MerkleTree(leaves, ethers.utils.keccak256, { sortPairs: true });
}

/**
 * Get the Merkle root from a tree
 * @param {MerkleTree} tree - MerkleTree instance
 * @returns {string} Hex-encoded Merkle root
 */
function getMerkleRoot(tree) {
	return tree.getHexRoot();
}

/**
 * Generate Merkle proofs for addresses
 * @param {MerkleTree} tree - MerkleTree instance
 * @param {string[]} addresses - Array of Ethereum addresses
 * @param {string[]} leaves - Array of leaf hashes (optional, will be generated if not provided)
 * @returns {Object} Object mapping addresses to their proof arrays
 */
function generateProofs(tree, addresses, leaves = null) {
	if (!leaves) {
		leaves = createLeaves(addresses);
	}

	const proofs = {};
	addresses.forEach((address, index) => {
		const leaf = leaves[index];
		const proof = tree.getHexProof(leaf);
		proofs[address] = proof;
	});

	return proofs;
}

/**
 * Generate complete Merkle tree with root and proofs (convenience function)
 * @param {string[]} addresses - Array of Ethereum addresses
 * @returns {Object} Object with merkleRoot, proofs, and totalAddresses
 */
function generateMerkleTree(addresses) {
	const tree = createMerkleTree(addresses);
	const root = getMerkleRoot(tree);
	const leaves = createLeaves(addresses);
	const proofs = generateProofs(tree, addresses, leaves);

	return {
		merkleRoot: root,
		proofs: proofs,
		totalAddresses: addresses.length,
		tree: tree, // Export tree for advanced usage
	};
}

/**
 * Process and validate an array of addresses
 * @param {string[]} addresses - Array of addresses to process
 * @param {boolean} silent - If true, don't log warnings about duplicates
 * @returns {string[]} Array of validated, normalized, and deduplicated addresses
 */
function processAddresses(addresses, silent = false) {
	if (addresses.length === 0) {
		throw new Error("No addresses provided");
	}

	// Validate and normalize addresses
	const validatedAddresses = addresses.map((addr) => validateAddress(addr));

	// Deduplicate
	const uniqueAddresses = [...new Set(validatedAddresses)];

	if (!silent && uniqueAddresses.length !== validatedAddresses.length) {
		console.log(
			`Warning: Removed ${validatedAddresses.length - uniqueAddresses.length} duplicate addresses`,
		);
	}

	return uniqueAddresses;
}

/**
 * Create leaves from addresses and amounts (keccak256(abi.encodePacked(address, amount)))
 * Used for coupon merkle trees where each address has an individual allocation
 * @param {Array<{address: string, amount: string|BigNumber}>} entries - Array of {address, amount} objects
 * @returns {string[]} Array of leaf hashes
 */
function createLeavesWithAmounts(entries) {
	return entries.map((entry) => {
		const address = validateAddress(entry.address);
		const amount = ethers.BigNumber.from(entry.amount);
		return ethers.utils.solidityKeccak256(
			["address", "uint256"],
			[address, amount],
		);
	});
}

/**
 * Create a Merkle tree from addresses and amounts
 * @param {Array<{address: string, amount: string|BigNumber}>} entries - Array of {address, amount} objects
 * @returns {MerkleTree} MerkleTree instance
 */
function createMerkleTreeWithAmounts(entries) {
	const leaves = createLeavesWithAmounts(entries);
	return new MerkleTree(leaves, ethers.utils.keccak256, { sortPairs: true });
}

/**
 * Generate Merkle proofs for addresses with amounts
 * @param {MerkleTree} tree - MerkleTree instance
 * @param {Array<{address: string, amount: string|BigNumber}>} entries - Array of {address, amount} objects
 * @param {string[]} leaves - Array of leaf hashes (optional, will be generated if not provided)
 * @returns {Object} Object mapping addresses to their proof arrays and amounts
 */
function generateProofsWithAmounts(tree, entries, leaves = null) {
	if (!leaves) {
		leaves = createLeavesWithAmounts(entries);
	}

	const proofs = {};
	entries.forEach((entry, index) => {
		const address = validateAddress(entry.address);
		const leaf = leaves[index];
		const proof = tree.getHexProof(leaf);
		proofs[address] = {
			proof: proof,
			amount: ethers.BigNumber.from(entry.amount).toString(),
		};
	});

	return proofs;
}

/**
 * Generate complete Merkle tree with root and proofs for addresses with amounts
 * @param {Array<{address: string, amount: string|BigNumber}>} entries - Array of {address, amount} objects
 * @returns {Object} Object with merkleRoot, proofs (with amounts), and totalAddresses
 */
function generateMerkleTreeWithAmounts(entries) {
	const tree = createMerkleTreeWithAmounts(entries);
	const root = getMerkleRoot(tree);
	const leaves = createLeavesWithAmounts(entries);
	const proofs = generateProofsWithAmounts(tree, entries, leaves);

	return {
		merkleRoot: root,
		proofs: proofs,
		totalAddresses: entries.length,
		tree: tree, // Export tree for advanced usage
	};
}

/**
 * Verify a Merkle proof
 * @param {string} root - Merkle root
 * @param {string[]} proof - Merkle proof array
 * @param {string} address - Address to verify
 * @returns {boolean} True if proof is valid
 */
function verifyProof(root, proof, address) {
	const leaf = ethers.utils.solidityKeccak256(["address"], [address]);
	const tree = new MerkleTree([leaf], ethers.utils.keccak256, {
		sortPairs: true,
	});
	return tree.verify(proof, leaf, root);
}

/**
 * Verify a Merkle proof with amount
 * @param {string} root - Merkle root
 * @param {string[]} proof - Merkle proof array
 * @param {string} address - Address to verify
 * @param {string|BigNumber} amount - Amount to verify
 * @returns {boolean} True if proof is valid
 */
function verifyProofWithAmount(root, proof, address, amount) {
	const validatedAddress = validateAddress(address);
	const amountBN = ethers.BigNumber.from(amount);
	const leaf = ethers.utils.solidityKeccak256(
		["address", "uint256"],
		[validatedAddress, amountBN],
	);
	const tree = new MerkleTree([leaf], ethers.utils.keccak256, {
		sortPairs: true,
	});
	return tree.verify(proof, leaf, root);
}

module.exports = {
	validateAddress,
	processAddresses,
	createLeaves,
	createMerkleTree,
	getMerkleRoot,
	generateProofs,
	generateMerkleTree,
	verifyProof,
	createLeavesWithAmounts,
	createMerkleTreeWithAmounts,
	generateProofsWithAmounts,
	generateMerkleTreeWithAmounts,
	verifyProofWithAmount,
};
