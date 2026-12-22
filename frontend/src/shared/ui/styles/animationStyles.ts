// Animation and transition constants for consistent styling
export const ANIMATION_CLASSES = {
  // Entrance animations
  FADE_IN: "animate-fade-in",
  FADE_IN_UP: "animate-fade-in-up",
  SLIDE_IN_RIGHT: "animate-slide-in-right",
  SLIDE_IN_LEFT: "animate-slide-in-left",
  SCALE_IN: "animate-scale-in",

  // Continuous animations
  FLOAT: "animate-float",
  PULSE_SOFT: "animate-pulse-soft",
  BOUNCE_GENTLE: "animate-bounce-gentle",
  SPIN: "animate-spin",

  // Animation delays
  DELAY_200: "animation-delay-200",
  DELAY_500: "animation-delay-500",
  DELAY_600: "animation-delay-600",
  DELAY_1000: "delay-1000",
} as const;

// Loading animation styles
export const LOADING_ANIMATIONS = {
  PULSE: "animate-pulse",
  SPIN: "animate-spin",
  BOUNCE: "animate-bounce",
  SKELETON: "animate-pulse bg-gray-200 dark:bg-gray-700 rounded-sm",
} as const;
