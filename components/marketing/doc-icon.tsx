import {
  BookOpen,
  Rocket,
  Code2,
  Puzzle,
  Webhook,
  Wallet,
  ShieldCheck,
  CalendarDays,
  Armchair,
  Users,
  Palette,
  Gift,
  Globe,
  Smartphone,
  Zap,
  BarChart3,
  Settings,
  Building2,
  CreditCard,
  Store,
  type LucideIcon,
} from "lucide-react";

// Whitelist of icons the editor can pick. Keeps the bundle small and lets
// us render admin-supplied icon names safely (no arbitrary imports).
export const DOC_ICONS: Record<string, LucideIcon> = {
  BookOpen,
  Rocket,
  Code2,
  Puzzle,
  Webhook,
  Wallet,
  ShieldCheck,
  CalendarDays,
  Armchair,
  Users,
  Palette,
  Gift,
  Globe,
  Smartphone,
  Zap,
  BarChart3,
  Settings,
  Building2,
  CreditCard,
  Store,
};

export const DOC_ICON_NAMES = Object.keys(DOC_ICONS);

export function DocIcon({
  name,
  className,
}: {
  name: string | null | undefined;
  className?: string;
}) {
  const Icon = (name && DOC_ICONS[name]) || BookOpen;
  return <Icon className={className} />;
}
