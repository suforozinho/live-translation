import type { Metadata } from "next";
import { DiagnosticsLoader } from "@/components/DiagnosticsLoader";

export const metadata: Metadata = { title: "Diagnostics · Live Translator" };

export default function DiagnosticsPage() {
  return <DiagnosticsLoader />;
}
