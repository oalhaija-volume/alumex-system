import type { ButtonHTMLAttributes, InputHTMLAttributes } from "react";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "default" | "outline" | "ghost";
  size?: "default" | "icon" | "sm";
};

export function Button({ variant = "default", size = "default", className = "", type = "button", ...props }: ButtonProps) {
  return <button type={type} className={`ss-button ss-button-${variant} ${size === "icon" ? "ss-button-icon" : ""} ${className}`} {...props} />;
}

export function Input({ className = "", ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`ss-input ${className}`} {...props} />;
}
