import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "./api.ts";

export const appQueryClient = (): QueryClient =>
  new QueryClient({
    defaultOptions: {
      queries: {
        retry: (n, error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && n < 1,
        refetchOnWindowFocus: true,
      },
    },
  });
