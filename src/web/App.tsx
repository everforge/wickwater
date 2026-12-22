import { useEffect, useState } from "react";
import { api, type User } from "./api";
import { go, useRoute } from "./router";
import { AuthPage } from "./pages/AuthPage";
import { HomePage } from "./pages/HomePage";
import { PlayPage } from "./pages/PlayPage";

export function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const route = useRoute();

  useEffect(() => {
    api<User>("GET", "/api/me").then(setUser, () => setUser(null));
  }, []);

  if (user === undefined) return <div className="loading">Loading…</div>;
  if (user === null) return <AuthPage onSignedIn={(u) => { setUser(u); go("/"); }} />;

  const logout = async () => {
    await api("POST", "/api/auth/logout");
    setUser(null);
  };

  return (
    <div className="app">
      <header className="topbar">
        <a href="#/" className="brand"><span className="wick" />Wickwater</a>
        <span className="spacer" />
        <span className="who">{user.name}</span>
        <button className="link" onClick={logout}>Sign out</button>
      </header>
      {route[0] === "deltas" && route[1] ? <PlayPage key={route[1]} deltaId={Number(route[1])} user={user} /> : <HomePage />}
    </div>
  );
}
