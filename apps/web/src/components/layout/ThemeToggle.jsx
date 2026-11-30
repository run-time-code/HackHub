import { Moon, Sun } from "lucide-react";
import { useTheme } from "../../providers/ThemeProvider";

export default function ThemeToggle({ compact = false }) {
  const { theme, setTheme } = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  const Icon = theme === "dark" ? Sun : Moon;

  return (
    <button
      type="button"
      className={`theme-toggle theme-toggle--single${compact ? " theme-toggle--compact" : ""}`}
      onClick={() => setTheme(next)}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
    >
      <Icon aria-hidden="true" />
    </button>
  );
}
