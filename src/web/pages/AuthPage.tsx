import { useState } from "react";
import { api, type User } from "../api";

export function AuthPage({ onSignedIn }: { onSignedIn: (u: User) => void }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      const body = mode === "login" ? { email, password } : { email, name, password };
      onSignedIn(await api<User>("POST", `/api/auth/${mode}`, body));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="auth">
      <form className="card" onSubmit={submit}>
        <h1><span className="wick" />Wickwater</h1>
        <p className="muted">Set lanterns adrift on a night river. Move a few stones, cut a channel, and steer each colour to its shrine.</p>
        <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></label>
        {mode === "signup" && <label>Name<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} /></label>}
        <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} /></label>
        {error && <div className="error" role="alert">{error}</div>}
        <button className="primary" type="submit">{mode === "login" ? "Sign in" : "Create account"}</button>
        <button type="button" className="link" onClick={() => setMode(mode === "login" ? "signup" : "login")}>
          {mode === "login" ? "New here? Create an account" : "Have an account? Sign in"}
        </button>
      </form>
    </div>
  );
}
