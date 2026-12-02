import assert from "node:assert/strict";

const CONSTRAINT_FAILURE = /Assert Failed\./u;

/** Missing inputs and runtime errors must never count as rejected circuit constraints. */
export async function assertConstraintViolation(calculateWitness, expectedMessage) {
  const originalError = console.error;
  console.error = () => {};
  try {
    await assert.rejects(calculateWitness, (error) => {
      const message = typeof error?.message === "string" ? error.message : "";
      assert.match(message, CONSTRAINT_FAILURE);
      if (expectedMessage instanceof RegExp) {
        assert.match(message, expectedMessage);
      } else if (expectedMessage !== undefined) {
        assert.equal(message, expectedMessage);
      }
      return true;
    });
  } finally {
    console.error = originalError;
  }
}
