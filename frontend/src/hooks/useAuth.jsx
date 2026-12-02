/**
 * Authentication context — provides user session, login, registration, logout, and password recovery.
 */

import { createContext, useContext, useEffect, useState } from "react";
import { api, token } from "../lib/api";
import { realtimeClient } from "../lib/realtime";

const AuthContext = createContext(null);

export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  // On initial mount, verify existing token
  useEffect(() => {
    if (!token.get()) {
      setReady(true);
      return;
    }

    api("/auth/me")
      .then(setUser)
      .catch(() => {
        token.clear();
        setUser(null);
      })
      .finally(() => setReady(true));
  }, []);

  const finish = (response) => {
    token.set(response.access_token);
    setUser(response.user);
  };

  const login = async (email, password) => {
    const response = await api("/auth/login", {
      method: "POST",
      form: new URLSearchParams({ username: email, password }),
    });
    finish(response);
    return response.user;
  };

  const register = async (payload) => {
    const response = await api("/auth/register", {
      method: "POST",
      body: payload,
    });
    finish(response);
    return response.user;
  };

  const forgotPassword = async (email) => {
    return await api("/auth/forgot-password", {
      method: "POST",
      body: { email },
    });
  };

  const resetPassword = async (payload) => {
    return await api("/auth/reset-password", {
      method: "POST",
      body: payload,
    });
  };

  const logout = () => {
    realtimeClient.disconnect();
    token.clear();
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        ready,
        login,
        register,
        forgotPassword,
        resetPassword,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
