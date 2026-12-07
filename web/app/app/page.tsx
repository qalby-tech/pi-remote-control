"use client";
import dynamic from "next/dynamic";
const App = dynamic(() => import("@/components/App"), { ssr: false, loading: () => <div className="boot" /> });
export default function Page() { return <App />; }
