import { capabilityFixture } from "./capability-fixtures.ts";

export const draftFixture = () => {
  const { team, checkedBy, checkedAt, reviewState, accepting, ...draft } = capabilityFixture();
  void [team, checkedBy, checkedAt, reviewState, accepting];
  return draft;
};
