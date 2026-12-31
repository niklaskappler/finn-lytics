"use client";
// URL-driven select: navigates on change, preserving other params (and clearing `reset` params).
import { useRouter, useSearchParams, usePathname } from "next/navigation";

export default function ScopeSelect({ name, value, options, placeholder, reset = [] }: { name: string; value: string; options: { value: string; label: string }[]; placeholder: string; reset?: string[] }) {
  const router = useRouter();
  const sp = useSearchParams();
  const path = usePathname();
  return (
    <select
      className="rounded-md border border-border bg-card px-2 py-1.5 text-sm"
      value={value}
      onChange={(e) => {
        const p = new URLSearchParams(sp.toString());
        if (e.target.value) p.set(name, e.target.value);
        else p.delete(name);
        for (const r of reset) p.delete(r);
        router.push(`${path}?${p.toString()}`);
      }}
    >
      <option value="">{placeholder}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </select>
  );
}
