import {
  Accessibility,
  Briefcase,
  Building2,
  ClipboardList,
  Clock,
  CreditCard,
  FileCheck,
  FileText,
  FlaskConical,
  HeartHandshake,
  PackageCheck,
  Pill,
  ShieldCheck,
  ShoppingBag,
  Star,
  Stethoscope,
  Users,
  Wrench,
  type LucideIcon,
} from 'lucide-react';

const ICON_MAP: Record<string, LucideIcon> = {
  Accessibility,
  Briefcase,
  Building2,
  ClipboardList,
  Clock,
  CreditCard,
  FileCheck,
  FileText,
  FlaskConical,
  HeartHandshake,
  PackageCheck,
  Pill,
  ShieldCheck,
  ShoppingBag,
  Star,
  Stethoscope,
  Users,
  Wrench,
};

export interface TotemQueueIconProps {
  name: string;
  color: string;
}

export function TotemQueueIcon({ name, color }: TotemQueueIconProps) {
  const Icon = ICON_MAP[name] ?? Users;
  return (
    <Icon
      size={32}
      strokeWidth={2}
      style={{ color }}
      className="shrink-0"
      aria-hidden="true"
    />
  );
}
