import React from "react"
import ReactDOM from "react-dom/client"
import "@fontsource-variable/inter/opsz.css"
import "./index.css"
import { setLocale } from "@shared/i18n"
import { useSettings } from "@/lib/hooks"
import { AppWindow } from "./app/AppWindow"

/** interview-agent: one window, always the app. */
function LocaleRoot() {
  const [settings] = useSettings()
  if (!settings) return null
  setLocale(settings.uiLocale)
  document.documentElement.lang = settings.uiLocale
  return <AppWindow key={settings.uiLocale} />
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <LocaleRoot />
  </React.StrictMode>
)
