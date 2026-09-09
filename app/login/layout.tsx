import { SessionProvider } from "@/components/session-provider";

// The login page is the only auth page that calls useSession() (to bounce
// already-signed-in users). Signup/invite/forgot/reset use plain fetch or
// signIn() and need no provider, so they stay unwrapped.
export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return <SessionProvider>{children}</SessionProvider>;
}
