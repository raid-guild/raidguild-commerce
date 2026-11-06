// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ERC721URIStorage} from "@openzeppelin/contracts/token/ERC721/extensions/ERC721URIStorage.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

/// Collectible only. No purchase access, refunds, airdrop rights or administrative burning.
contract CommerceReceipt is ERC721URIStorage, AccessControl {
    bytes32 public constant MINTER_ROLE = keccak256("MINTER_ROLE");
    struct Issuance { address recipient; bytes32 uriHash; }
    mapping(bytes32 => Issuance) public issuance;
    event ReceiptMinted(bytes32 indexed receiptId, uint256 indexed tokenId, address indexed recipient, bytes32 uriHash);
    constructor(address admin, address minter) ERC721("RaidGuild Commerce Receipts", "RGRECEIPT") {
        require(admin != address(0) && minter != address(0), "ZERO_ADDRESS");
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(MINTER_ROLE, minter);
    }
    function mintReceipt(bytes32 receiptId, address recipient, string calldata uri) external onlyRole(MINTER_ROLE) {
        require(receiptId != bytes32(0) && recipient != address(0), "INVALID_RECEIPT");
        require(bytes(uri).length > 0 && bytes(uri).length <= 24000, "INVALID_URI");
        require(issuance[receiptId].recipient == address(0), "ALREADY_MINTED");
        bytes32 uriHash = keccak256(bytes(uri));
        issuance[receiptId] = Issuance(recipient, uriHash);
        // Record immutable issuance before any receiver callback. No external URI setter exists.
        _safeMint(recipient, uint256(receiptId));
        _setTokenURI(uint256(receiptId), uri);
        emit ReceiptMinted(receiptId, uint256(receiptId), recipient, uriHash);
    }
    function supportsInterface(bytes4 interfaceId) public view override(ERC721URIStorage, AccessControl) returns (bool) { return super.supportsInterface(interfaceId); }
}
