import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number };
const icon = (path: string) => function Icon({ size = 18, ...props }: IconProps) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}><path d={path} /></svg>;
};

export const Minus = icon("M5 12h14");
export const Plus = icon("M5 12h14M12 5v14");
export const RotateCcw = icon("M3 10a9 9 0 1 1 2 8M3 4v6h6");
export const Upload = icon("M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5");
export const FileCheck2 = icon("M14 2H4v20h16V8l-6-6v6h6M8 15l3 3 5-6");
export const AlertCircle = icon("M12 8v5m0 4h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0");
export const ChevronDown = icon("m6 9 6 6 6-6");
