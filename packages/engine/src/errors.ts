// Errors shared by the kernel and the country modules. A healthcare rule a pack cannot satisfy (no band for an age, no
// rating area for a county) is a HealthcareRuleError whichever country raised it; lever pricing treats it as a case
// the lever cannot be priced for.

export class PlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlanError';
  }
}

export class HealthcareRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HealthcareRuleError';
  }
}
