
import { createContext, useContext, useState } from "react";
import api from "../services/api";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
      const savedUser = localStorage.getItem("webhookops_user");
      return savedUser ? JSON.parse(savedUser) : null;
    } catch {
      localStorage.removeItem("webhookops_user");
      return null;
    }
  });

  async function login(email, password) {
    const response = await api.post("/auth/login", {
      email,
      password,
    });

    const { token, user } = response.data;

    localStorage.setItem("webhookops_token", token);
    localStorage.setItem("webhookops_user", JSON.stringify(user));

    setUser(user);
    return user;
  }

  async function register(email, password) {
    const response = await api.post("/auth/register", {
      email,
      password,
    });

    const { token, user } = response.data;

    localStorage.setItem("webhookops_token", token);
    localStorage.setItem("webhookops_user", JSON.stringify(user));

    setUser(user);
    return user;
  }

  function logout() {
    localStorage.removeItem("webhookops_token");
    localStorage.removeItem("webhookops_user");
    setUser(null);
  }

  return (
    <AuthContext.Provider
      value={{ user, login, register, logout, isAuthenticated: !!user }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
