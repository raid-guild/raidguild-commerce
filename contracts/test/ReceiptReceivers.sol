// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
interface Mintable {function mintReceipt(bytes32,address,string calldata) external;}
contract RejectingReceiver {}
contract ReentrantReceiver {
 bool public duplicateBlocked;
 function onERC721Received(address,address,uint256 tokenId,bytes calldata) external returns(bytes4){
  try Mintable(msg.sender).mintReceipt(bytes32(tokenId),address(this),"duplicate") { revert("DUPLICATE_ALLOWED"); } catch { duplicateBlocked=true; }
  return 0x150b7a02;
 }
}
