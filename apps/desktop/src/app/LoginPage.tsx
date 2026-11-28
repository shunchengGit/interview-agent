import { useState } from "react"
import type { AccountState } from "@shared/account"
import { api } from "@/lib/api"
import { Button, inputClass } from "./ui"

export function LoginPage({ account }: { account: AccountState }) {
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [local, setLocal] = useState<string | null>(null)
  const busy = account.status === "signing-in"
  const error = local ?? account.error

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!username.trim() || !password) return setLocal("请输入账号和密码")
    setLocal(null)
    const s = await api.invoke("account:login", { username: username.trim(), password })
    if (s.status !== "signed-in") setPassword("")
  }

  return (
    <div className="drag grid h-full place-items-center bg-gradient-to-b from-[#dcebfb] via-[#f5f9fe] to-white">
      <form onSubmit={submit} className="no-drag w-[360px] rounded-2xl bg-white p-8 pt-10 shadow-[0_10px_40px_rgba(47,107,242,0.12)]">
        <h1 className="mb-2 text-center text-[24px] font-bold text-[#1f2733]">面试助手</h1>
        <p className="mb-6 text-center text-[13px] text-[#6f7887]">使用管理员发放的账号登录</p>
        <div className="mb-4">
          <label className="mb-1.5 block text-[13px] font-medium text-[#1f2733]">账号</label>
          <input className={inputClass} value={username} onChange={(e) => { setUsername(e.target.value); setLocal(null) }}
            autoFocus autoComplete="username" autoCapitalize="off" spellCheck={false} maxLength={32} placeholder="请输入账号" />
        </div>
        <div className="mb-4">
          <label className="mb-1.5 block text-[13px] font-medium text-[#1f2733]">密码</label>
          <input className={inputClass} type="password" value={password} onChange={(e) => { setPassword(e.target.value); setLocal(null) }}
            autoComplete="current-password" maxLength={128} placeholder="请输入密码" />
        </div>
        <div className="mb-4 min-h-[22px] text-[13px] text-[#d64545]">{error}</div>
        <Button type="submit" variant="primary" className="w-full py-2.5 text-[15px]" disabled={busy}>{busy ? "登录中…" : "登录"}</Button>
      </form>
    </div>
  )
}
