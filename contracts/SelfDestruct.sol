// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

contract SelfDestruct {
    receive() external payable {}

    function destroy(address payable target) external {
        selfdestruct(target);
    }
}

