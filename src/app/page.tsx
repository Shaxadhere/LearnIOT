"use client";
import dynamic from "next/dynamic";

const Workbench = dynamic(() => import("@/components/Workbench"), {
  ssr: false,
  loading: () => (
    <div className="flex h-screen items-center justify-center bg-[#0b0d10] text-sm text-zinc-500">Setting up the workbench…</div>
  ),
});

export default function Home() {
  return <Workbench />;
}
