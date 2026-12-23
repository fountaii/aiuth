/** Fill these in before you launch: both legal pages show them. */
export const LEGAL = {
  operator: "aiuth",
  contactEmail: "support@aiuth.dev",
  updated: "December 23, 2026",
};

export const CUSTOM_PLAN = {
  name: "Custom",
  summary: "More apps, more users or terms of your own. Tell us what you need and we’ll send a price.",
  href: `mailto:${LEGAL.contactEmail}?subject=${encodeURIComponent("aiuth Custom plan")}`,
};
