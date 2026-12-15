import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// relative asset paths: the built site works from any host and any repo name
export default defineConfig({ plugins: [react()], base: "./" });
