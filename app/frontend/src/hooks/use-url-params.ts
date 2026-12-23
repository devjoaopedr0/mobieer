import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";

/**
 * Chama `apply` com os parâmetros do endereço ao abrir a tela e a cada nova
 * navegação para ela, mesmo com a tela já aberta ou com o mesmo endereço
 * (clicar duas vezes no mesmo aviso do sino abre o registro de novo).
 */
export function useUrlParams(apply: (params: URLSearchParams) => void) {
  const { key, search } = useLocation();
  const latest = useRef(apply);
  latest.current = apply;
  useEffect(() => latest.current(new URLSearchParams(search)), [key, search]);
}
