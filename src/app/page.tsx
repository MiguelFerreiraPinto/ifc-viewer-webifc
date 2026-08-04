"use client";

import dynamic from "next/dynamic";

const IfcViewer = dynamic(() => import("@/components/IfcViewer"), {
  ssr: false,
});

export default function Home() {
  return <IfcViewer />;
}
