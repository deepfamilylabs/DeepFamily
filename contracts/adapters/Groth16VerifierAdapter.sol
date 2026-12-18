// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IShieldedPoolVerifierAdapter} from "../interfaces/IShieldedPoolVerifierAdapter.sol";
import {ProofConstants} from "../libraries/ProofConstants.sol";

interface IGroth16PersonRelationVerifier {
  function verifyProof(
    uint256[2] calldata a,
    uint256[2][2] calldata b,
    uint256[2] calldata c,
    uint256[4] calldata publicSignals
  ) external view returns (bool);
}

interface IGroth16Verifier7 {
  function verifyProof(
    uint256[2] calldata a,
    uint256[2][2] calldata b,
    uint256[2] calldata c,
    uint256[7] calldata publicSignals
  ) external view returns (bool);
}

interface IGroth16Verifier10 {
  function verifyProof(
    uint256[2] calldata a,
    uint256[2][2] calldata b,
    uint256[2] calldata c,
    uint256[10] calldata publicSignals
  ) external view returns (bool);
}

interface IGroth16Verifier14 {
  function verifyProof(
    uint256[2] calldata a,
    uint256[2][2] calldata b,
    uint256[2] calldata c,
    uint256[14] calldata publicSignals
  ) external view returns (bool);
}

interface IGroth16Verifier26 {
  function verifyProof(
    uint256[2] calldata a,
    uint256[2][2] calldata b,
    uint256[2] calldata c,
    uint256[26] calldata publicSignals
  ) external view returns (bool);
}

interface IGroth16Verifier16 {
  function verifyProof(
    uint256[2] calldata a,
    uint256[2][2] calldata b,
    uint256[2] calldata c,
    uint256[16] calldata publicSignals
  ) external view returns (bool);
}

contract Groth16VerifierAdapter is IShieldedPoolVerifierAdapter {
  error UnsupportedProofEncoding();
  error MalformedProofData();
  error UnsupportedPurpose();
  error InvalidVerifier();
  error VerifierNotConfigured(uint8 purpose);

  uint256 internal constant GROTH16_ABC_PAYLOAD_LENGTH = 256;

  address private immutable PERSON_VERIFIER;
  address private immutable MINT_DISCLOSURE_VERIFIER;
  address private immutable SHIELD_VERIFIER;
  address private immutable FUND_VERIFIER;
  address private immutable CLAIM_VERIFIER;
  address private immutable CLAIM32_VERIFIER;
  address private immutable PRIVATE_TRANSFER_VERIFIER;
  address private immutable UNSHIELD_VERIFIER;
  address private immutable PRIVATE_TRANSFER4_VERIFIER;
  address private immutable UNSHIELD4_VERIFIER;

  /// @param shieldedVerifiers Five actions in enum order, then Claim32, PrivateTransfer4
  /// and Unshield4. A zero address disables the route.
  constructor(
    address _personVerifier,
    address _mintDisclosureVerifier,
    address[8] memory shieldedVerifiers
  ) {
    // An unset identity route is disabled. Every enabled route must contain code.
    if (_personVerifier != address(0)) {
      _validateVerifier(_personVerifier);
      PERSON_VERIFIER = _personVerifier;
    }
    if (_mintDisclosureVerifier != address(0)) {
      _validateVerifier(_mintDisclosureVerifier);
      MINT_DISCLOSURE_VERIFIER = _mintDisclosureVerifier;
    }
    for (uint256 i = 0; i < shieldedVerifiers.length; ++i) {
      if (shieldedVerifiers[i] != address(0)) _validateVerifier(shieldedVerifiers[i]);
    }
    if (shieldedVerifiers[5] != address(0) && shieldedVerifiers[2] == address(0))
      revert InvalidVerifier();
    SHIELD_VERIFIER = shieldedVerifiers[0];
    FUND_VERIFIER = shieldedVerifiers[1];
    CLAIM_VERIFIER = shieldedVerifiers[2];
    PRIVATE_TRANSFER_VERIFIER = shieldedVerifiers[3];
    UNSHIELD_VERIFIER = shieldedVerifiers[4];
    CLAIM32_VERIFIER = shieldedVerifiers[5];
    PRIVATE_TRANSFER4_VERIFIER = shieldedVerifiers[6];
    UNSHIELD4_VERIFIER = shieldedVerifiers[7];
  }

  function personVerifier() external view returns (address) {
    return PERSON_VERIFIER;
  }

  function mintDisclosureVerifier() external view returns (address) {
    return MINT_DISCLOSURE_VERIFIER;
  }

  function shieldVerifier() external view returns (address) {
    return SHIELD_VERIFIER;
  }

  function fundVerifier() external view returns (address) {
    return FUND_VERIFIER;
  }

  function claimVerifier() external view returns (address) {
    return CLAIM_VERIFIER;
  }

  function claim32Verifier() external view returns (address) {
    return CLAIM32_VERIFIER;
  }

  function privateTransferVerifier() external view returns (address) {
    return PRIVATE_TRANSFER_VERIFIER;
  }

  function unshieldVerifier() external view returns (address) {
    return UNSHIELD_VERIFIER;
  }

  function privateTransfer4Verifier() external view returns (address) {
    return PRIVATE_TRANSFER4_VERIFIER;
  }

  function unshield4Verifier() external view returns (address) {
    return UNSHIELD4_VERIFIER;
  }

  /** @notice Returns a known route's verifier, or zero when the route was explicitly disabled. */
  function verifierForPurpose(uint8 purpose) public view returns (address) {
    if (purpose == ProofConstants.PROOF_PURPOSE_PERSON_RELATION) return PERSON_VERIFIER;
    if (purpose == ProofConstants.PROOF_PURPOSE_MINT_DISCLOSURE) {
      return MINT_DISCLOSURE_VERIFIER;
    }
    if (purpose == ProofConstants.PROOF_PURPOSE_SHIELDED_SHIELD) return SHIELD_VERIFIER;
    if (purpose == ProofConstants.PROOF_PURPOSE_SHIELDED_FUND) return FUND_VERIFIER;
    if (purpose == ProofConstants.PROOF_PURPOSE_SHIELDED_CLAIM) return CLAIM_VERIFIER;
    if (purpose == ProofConstants.PROOF_PURPOSE_SHIELDED_PRIVATE_TRANSFER) {
      return PRIVATE_TRANSFER_VERIFIER;
    }
    if (purpose == ProofConstants.PROOF_PURPOSE_SHIELDED_UNSHIELD) return UNSHIELD_VERIFIER;
    revert UnsupportedPurpose();
  }

  function supportsPurpose(uint8 purpose) external view override returns (bool) {
    return
      purpose <= ProofConstants.PROOF_PURPOSE_SHIELDED_UNSHIELD &&
      verifierForPurpose(purpose) != address(0);
  }

  function supportsShieldedPool() external view override returns (bool) {
    return
      SHIELD_VERIFIER != address(0) &&
      FUND_VERIFIER != address(0) &&
      CLAIM_VERIFIER != address(0) &&
      PRIVATE_TRANSFER_VERIFIER != address(0) &&
      UNSHIELD_VERIFIER != address(0) &&
      CLAIM32_VERIFIER != address(0) &&
      PRIVATE_TRANSFER4_VERIFIER != address(0) &&
      UNSHIELD4_VERIFIER != address(0);
  }

  /// @notice Verify the proof against the configured route for this purpose and signal count.
  function verifyProof(
    uint8 purpose,
    uint8 proofEncodingId,
    bytes calldata proofData,
    uint256[] calldata publicSignals
  ) external view override returns (bool ok) {
    if (proofEncodingId != ProofConstants.PROOF_ENCODING_ID_ABI_GROTH16_ABC) {
      revert UnsupportedProofEncoding();
    }
    if (proofData.length != GROTH16_ABC_PAYLOAD_LENGTH) {
      revert MalformedProofData();
    }

    address verifier = verifierForPurpose(purpose);
    if (
      purpose == ProofConstants.PROOF_PURPOSE_SHIELDED_PRIVATE_TRANSFER &&
      publicSignals.length == ProofConstants.SHIELDED_PRIVATE_TRANSFER_4_PUBLIC_SIGNALS_LEN
    ) {
      verifier = PRIVATE_TRANSFER4_VERIFIER;
    } else if (
      purpose == ProofConstants.PROOF_PURPOSE_SHIELDED_UNSHIELD &&
      publicSignals.length == ProofConstants.SHIELDED_UNSHIELD_4_PUBLIC_SIGNALS_LEN
    ) {
      verifier = UNSHIELD4_VERIFIER;
    } else if (publicSignals.length != _publicSignalsLength(purpose)) {
      revert MalformedProofData();
    }
    if (verifier == address(0)) revert VerifierNotConfigured(purpose);

    (uint256[2] memory a, uint256[2][2] memory b, uint256[2] memory c) = abi.decode(
      proofData,
      (uint256[2], uint256[2][2], uint256[2])
    );

    if (purpose == ProofConstants.PROOF_PURPOSE_PERSON_RELATION) {
      return
        IGroth16PersonRelationVerifier(verifier).verifyProof(a, b, c, _signals4(publicSignals));
    }

    if (purpose == ProofConstants.PROOF_PURPOSE_MINT_DISCLOSURE) {
      return IGroth16Verifier7(verifier).verifyProof(a, b, c, _signals7(publicSignals));
    }

    if (purpose == ProofConstants.PROOF_PURPOSE_SHIELDED_CLAIM && CLAIM32_VERIFIER != address(0)) {
      if (_validClaim32(a, b, c, publicSignals)) return true;
    }
    return _verifyShieldedAction(verifier, a, b, c, publicSignals);
  }

  // A failed short-path verification must still try the full-depth claim circuit.
  function _validClaim32(
    uint256[2] memory a,
    uint256[2][2] memory b,
    uint256[2] memory c,
    uint256[] calldata publicSignals
  ) private view returns (bool) {
    try
      IGroth16Verifier14(CLAIM32_VERIFIER).verifyProof(a, b, c, _signals14(publicSignals))
    returns (bool valid) {
      return valid;
    } catch {
      return false;
    }
  }

  function _verifyShieldedAction(
    address verifier,
    uint256[2] memory a,
    uint256[2][2] memory b,
    uint256[2] memory c,
    uint256[] calldata publicSignals
  ) private view returns (bool) {
    uint256 length = publicSignals.length;
    if (length == 7) {
      return IGroth16Verifier7(verifier).verifyProof(a, b, c, _signals7(publicSignals));
    }
    if (length == 10) {
      return IGroth16Verifier10(verifier).verifyProof(a, b, c, _signals10(publicSignals));
    }
    if (length == 26) {
      return IGroth16Verifier26(verifier).verifyProof(a, b, c, _signals26(publicSignals));
    }
    if (length == 16) {
      return IGroth16Verifier16(verifier).verifyProof(a, b, c, _signals16(publicSignals));
    }
    return IGroth16Verifier14(verifier).verifyProof(a, b, c, _signals14(publicSignals));
  }

  // The purpose selects the verifier. Each conversion also enforces its exact ABI
  // width so a route change cannot silently pad or truncate a public signal vector.
  function _signals4(uint256[] calldata source) private pure returns (uint256[4] memory signals) {
    if (source.length != signals.length) revert MalformedProofData();
    for (uint256 i = 0; i < signals.length; ++i) signals[i] = source[i];
  }

  function _signals7(uint256[] calldata source) private pure returns (uint256[7] memory signals) {
    if (source.length != signals.length) revert MalformedProofData();
    for (uint256 i = 0; i < signals.length; ++i) signals[i] = source[i];
  }

  function _signals10(uint256[] calldata source) private pure returns (uint256[10] memory signals) {
    if (source.length != signals.length) revert MalformedProofData();
    for (uint256 i = 0; i < signals.length; ++i) signals[i] = source[i];
  }

  function _signals14(uint256[] calldata source) private pure returns (uint256[14] memory signals) {
    if (source.length != signals.length) revert MalformedProofData();
    for (uint256 i = 0; i < signals.length; ++i) signals[i] = source[i];
  }

  function _signals16(uint256[] calldata source) private pure returns (uint256[16] memory signals) {
    if (source.length != signals.length) revert MalformedProofData();
    for (uint256 i = 0; i < signals.length; ++i) signals[i] = source[i];
  }

  function _signals26(uint256[] calldata source) private pure returns (uint256[26] memory signals) {
    if (source.length != signals.length) revert MalformedProofData();
    for (uint256 i = 0; i < signals.length; ++i) signals[i] = source[i];
  }

  function _publicSignalsLength(uint8 purpose) private pure returns (uint256) {
    if (purpose == ProofConstants.PROOF_PURPOSE_PERSON_RELATION) {
      return ProofConstants.PERSON_RELATION_PUBLIC_SIGNALS_LEN;
    }
    if (purpose == ProofConstants.PROOF_PURPOSE_MINT_DISCLOSURE) {
      return ProofConstants.MINT_DISCLOSURE_PUBLIC_SIGNALS_LEN;
    }
    if (purpose == ProofConstants.PROOF_PURPOSE_SHIELDED_SHIELD) {
      return ProofConstants.SHIELDED_SHIELD_PUBLIC_SIGNALS_LEN;
    }
    if (purpose == ProofConstants.PROOF_PURPOSE_SHIELDED_FUND) {
      return ProofConstants.SHIELDED_FUND_PUBLIC_SIGNALS_LEN;
    }
    if (purpose == ProofConstants.PROOF_PURPOSE_SHIELDED_CLAIM) {
      return ProofConstants.SHIELDED_CLAIM_PUBLIC_SIGNALS_LEN;
    }
    if (purpose == ProofConstants.PROOF_PURPOSE_SHIELDED_PRIVATE_TRANSFER) {
      return ProofConstants.SHIELDED_PRIVATE_TRANSFER_PUBLIC_SIGNALS_LEN;
    }
    if (purpose == ProofConstants.PROOF_PURPOSE_SHIELDED_UNSHIELD) {
      return ProofConstants.SHIELDED_UNSHIELD_PUBLIC_SIGNALS_LEN;
    }
    revert UnsupportedPurpose();
  }

  function _validateVerifier(address verifier) private view {
    if (verifier.code.length == 0) revert InvalidVerifier();
  }
}
