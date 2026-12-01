import assert from "node:assert/strict";

/** Missing inputs and runtime errors must never count as rejected circuit constraints. */
export async function assertConstraintViolation(
  calculateWitness,
  expectedMessage = /Assert Failed\./u,
) {
  const originalError = console.error;
  console.error = () => {};
  try {
    await assert.rejects(calculateWitness, { message: expectedMessage });
  } finally {
    console.error = originalError;
  }
}
