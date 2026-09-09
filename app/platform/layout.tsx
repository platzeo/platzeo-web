import { PlatformSidebar } from "@/components/platform/sidebar";
import { SessionProvider } from "@/components/session-provider";

export default function PlatformLayout({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <div className="flex min-h-screen bg-[var(--color-surface)]">
        <PlatformSidebar />
        <div className="flex-1 flex flex-col min-w-0 w-full">{children}</div>
      </div>
    </SessionProvider>
  );
}
