const AnimatedBackground = () => {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-background transition-colors duration-300"
    >
      {/* Subtle drifting QR-inspired dot matrix */}
      <div className="nexqr-dot-grid animate-nexqr-grid absolute -inset-12 opacity-60 dark:opacity-80" />

      {/* Ambient Amber Gold (#EBAE29) orb */}
      <div
        className="animate-nexqr-orb-gold absolute -top-28 -left-24 h-[34rem] w-[34rem] rounded-full blur-[110px] dark:blur-[130px]"
        style={{
          background:
            'radial-gradient(circle at center, hsl(var(--brand-gold) / 0.42) 0%, hsl(var(--brand-gold) / 0.14) 48%, transparent 72%)',
        }}
      />

      {/* Ambient Emerald Teal (#589C80) orb */}
      <div
        className="animate-nexqr-orb-teal absolute -right-24 top-1/4 h-[38rem] w-[38rem] rounded-full blur-[120px] dark:blur-[140px]"
        style={{
          background:
            'radial-gradient(circle at center, hsl(var(--brand-teal) / 0.45) 0%, hsl(var(--brand-teal) / 0.16) 50%, transparent 74%)',
        }}
      />

      {/* Ambient Warm Cream (#F5EED2) soft luminance orb */}
      <div
        className="animate-nexqr-orb-cream absolute -bottom-36 left-1/3 h-[32rem] w-[32rem] rounded-full blur-[120px]"
        style={{
          background:
            'radial-gradient(circle at center, hsl(var(--brand-cream) / 0.28) 0%, hsl(var(--brand-gold) / 0.12) 45%, transparent 72%)',
        }}
      />

      {/* Diagonal soft palette sheen inspired by the #EBAE29 -> #589C80 -> #132228 gradient */}
      <div
        className="animate-nexqr-beam absolute -inset-x-1/4 top-1/3 h-64 rounded-full blur-[90px]"
        style={{
          background:
            'linear-gradient(90deg, transparent 0%, hsl(var(--brand-gold) / 0.22) 25%, hsl(var(--brand-teal) / 0.28) 60%, transparent 100%)',
        }}
      />

      {/* Gentle radial vignette to keep foreground content crisp and readable */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse at 50% 25%, transparent 35%, hsl(var(--background) / 0.72) 100%)',
        }}
      />
    </div>
  );
};

export default AnimatedBackground;
