export const sections = [
  { id: "features", label: "Features" },
  { id: "models", label: "AI Models" },
  { id: "use-cases", label: "Use Cases" },
  { id: "faq", label: "FAQ" },
] as const;

export const models = [
  {
    name: "SenseNova 6.8 Flash Lite",
    short: "Flash Lite",
    description:
      "An everyday starting point for writing, coding, and asking questions about images.",
    availability: "Default model for eligible accounts",
    levels: ["Instant", "Low", "Medium", "High", "Max"],
  },
  {
    name: "SenseNova 6.9 Flash",
    short: "Flash",
    description:
      "A second option for text-based writing, analysis, and problem-solving.",
    availability: "Text only in the ELFI CHAT pilot",
    levels: ["Instant", "Low", "High", "Max"],
  },
] as const;

export const reasoning = [
  {
    name: "Instant",
    example: "Ask what a term means or request a short rewrite.",
    detail: "Quick questions",
  },
  {
    name: "Low",
    example: "Draft an agenda or talk through a small code change.",
    detail: "Everyday assistance",
  },
  {
    name: "Medium",
    example: "Compare two approaches before choosing one.",
    detail: "Balanced reasoning",
  },
  {
    name: "High",
    example: "Break a complex question into assumptions and trade-offs.",
    detail: "Complex questions",
  },
  {
    name: "Max",
    example: "Work through a demanding question with several constraints.",
    detail: "Demanding tasks",
  },
] as const;

export const questions = [
  [
    "What is ELFI CHAT?",
    "ELFI CHAT is an account-based AI workspace for writing, coding, learning, and exploring ideas. Saved conversations are available in your workspace.",
  ],
  [
    "Which AI models does ELFI CHAT support?",
    "SenseNova 6.8 Flash Lite is the default for eligible accounts. SenseNova 6.9 Flash is available through the restricted pilot. Model access depends on account eligibility and deployment settings.",
  ],
  [
    "Can I upload images?",
    "Eligible accounts can attach JPEG and PNG images for analysis with Flash Lite. ELFI CHAT currently limits 6.9 Flash to text.",
  ],
  [
    "How do reasoning levels work?",
    "Reasoning choices let you choose a setting for a task. Both models offer Instant, Low, High, and Max. Flash Lite also offers Medium. Response quality and timing vary by request.",
  ],
  [
    "Can I search and export conversations?",
    "Yes. Search saved conversations by title or message text, and export conversations as Markdown or plain text.",
  ],
  [
    "How are submitted images handled?",
    "Attachments are stored privately in your account workspace. Images you submit for analysis are sent to SenseNova for processing.",
  ],
  [
    "Can I use ELFI CHAT on mobile?",
    "Yes. The workspace adapts to mobile browsers, including conversation history, model controls, and image attachments.",
  ],
] as const;
