"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Eye,
  EyeOff,
  Lock,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { MyWaveLogo } from "@/components/MyWaveLogo";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";

interface HealthConfig {
  readyForAuth: boolean;
  readyForProvider: boolean;
  ownerPasswordConfigured: boolean;
  sessionSecretConfigured: boolean;
  sessionSecretStrong: boolean;
  spoofwaveApiKeyConfigured: boolean;
}

export default function LoginPage() {
  const router = useRouter();
  const passwordId = useId();
  const errorId = useId();
  const passwordRef = useRef<HTMLInputElement>(null);

  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [health, setHealth] = useState<HealthConfig | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/health", { cache: "no-store" })
      .then((res) => res.json())
      .then((data: { config?: HealthConfig }) => {
        if (active && data.config) {
          setHealth(data.config);
        }
      })
      .catch(() => {
        // Ignore transient health check error
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setServerError(null);

    if (!password.trim()) {
      setFieldError("Enter your MyWave owner password.");
      passwordRef.current?.focus();
      return;
    }

    setFieldError(null);
    setSubmitting(true);

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });

      const data = (await res.json()) as {
        success?: boolean;
        message?: string;
      };

      if (!res.ok || !data.success) {
        setServerError(data.message ?? "Sign in failed. Check your password.");
        setSubmitting(false);
        return;
      }

      router.push("/");
      router.refresh();
    } catch {
      setServerError("Network error while signing in. Please try again.");
      setSubmitting(false);
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-transparent px-4 py-12">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(139,92,246,0.14),transparent_56%),radial-gradient(ellipse_at_bottom_right,rgba(92,225,185,0.06),transparent_50%)]"
      />

      <main className="relative z-10 w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center">
          <MyWaveLogo />
          <p className="mw-type-label mt-6">Authenticated Session Gateway</p>
          <h1 className="mw-type-page mt-2">
            Private Telecom Control Panel
          </h1>
          <p className="mw-type-supporting mt-2">
            Sign in with your owner password to access SpoofWave SIP operations.
          </p>
        </div>

        {health && !health.readyForAuth && (
          <GlassCard
            as="aside"
            role="status"
            elevation="elevated"
            padding="compact"
            className="border-[var(--mw-badge-warning-border)] bg-[var(--mw-badge-warning-bg)] text-[var(--mw-text)]"
          >
            <div className="flex items-start gap-4">
              <ShieldAlert
                className="mt-0.5 h-5 w-5 shrink-0 text-[var(--mw-warning-icon)]"
                aria-hidden="true"
              />
              <div>
                <p className="text-sm font-semibold">Server Environment Incomplete</p>
                <ul className="mt-2 space-y-1 text-xs text-[var(--mw-warning-ink)]">
                  {!health.ownerPasswordConfigured && (
                    <li>• Set <code className="font-mono">MYWAVE_PASSWORD</code></li>
                  )}
                  {(!health.sessionSecretConfigured || !health.sessionSecretStrong) && (
                    <li>
                      • Set <code className="font-mono">SESSION_SECRET</code> (at least 16 characters)
                    </li>
                  )}
                  {!health.spoofwaveApiKeyConfigured && (
                    <li>
                      • Set <code className="font-mono">SPOOFWAVE_API_KEY</code> for live provider calls
                    </li>
                  )}
                </ul>
              </div>
            </div>
          </GlassCard>
        )}

        <GlassCard elevation="hero" padding="spacious">
          <form onSubmit={handleSubmit} noValidate className="space-y-6">
            <div>
              <label
                htmlFor={passwordId}
                className="block text-sm font-medium text-[var(--mw-text)]"
              >
                Owner Password <span aria-hidden="true" className="text-[var(--mw-accent-bright)]">*</span>
              </label>
              <div className="relative mt-2">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-[var(--mw-text-secondary)]"
                >
                  <Lock className="h-4 w-4" />
                </span>
                <input
                  ref={passwordRef}
                  id={passwordId}
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (fieldError) setFieldError(null);
                  }}
                  onBlur={() => {
                    if (password.length > 0 && !password.trim()) {
                      setFieldError("Password cannot be whitespace only.");
                    }
                  }}
                  aria-invalid={fieldError ? "true" : "false"}
                  aria-describedby={fieldError ? errorId : undefined}
                  placeholder="Enter MYWAVE_PASSWORD"
                  className={`mw-input w-full pl-10 pr-12 ${
                    fieldError ? "user-invalid-fallback" : ""
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-pressed={showPassword}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute inset-y-1 right-1.5 inline-flex w-10 items-center justify-center rounded-lg text-[var(--mw-text-secondary)] hover:bg-[var(--mw-control-hover)] hover:text-[var(--mw-text)]"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
              {fieldError && (
                <p id={errorId} className="mt-2 flex items-center gap-1.5 text-xs text-[var(--mw-danger-ink)]">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[var(--mw-danger-icon)]" aria-hidden="true" />
                  <span>{fieldError}</span>
                </p>
              )}
            </div>

            {serverError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-[var(--mw-badge-danger-border)] bg-[var(--mw-badge-danger-bg)] px-4 py-3 text-sm text-[var(--mw-danger-ink)]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--mw-danger-icon)]" aria-hidden="true" />
                <span>{serverError}</span>
              </div>
            )}

            <Button
              type="submit"
              variant="primary"
              size="lg"
              fullWidth
              disabled={submitting}
            >
              {submitting ? "Verifying session..." : "Sign In to MyWave"}
            </Button>
          </form>

          <div className="mt-6 flex items-center justify-between border-t border-[var(--mw-border)] pt-4 text-xs text-[var(--mw-text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-[var(--mw-success-ink)]" aria-hidden="true" />
              Signed HTTP-Only Cookie
            </span>
            <span>No client API keys</span>
          </div>
        </GlassCard>
      </main>
    </div>
  );
}
