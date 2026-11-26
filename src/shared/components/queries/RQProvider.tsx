import {
  MutationCache,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";

import type { AppError } from "@/shared/api/common.dto";
import { useStore } from "@/shared/store/rootStore";

// One client per window: each Tauri window is its own JS context.
export const queryClient = new QueryClient({
  // Every failed mutation (a setting that didn't save, …) goes to the error slice; `ErrorAlert` shows it.
  mutationCache: new MutationCache({
    // `meta.ownError`: the screen that asked shows it itself.
    onError: (error, _vars, _ctx, mutation) => {
      if (!mutation.meta?.ownError)
        useStore.getState().showError(error as unknown as AppError);
    },
  }),
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retryOnMount: true,
      staleTime: 60 * 1_000,
      gcTime: 120 * 1_000,
    },
  },
});

export default function RQProvider({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <QueryClientProvider client={queryClient}>
      {children}
      {import.meta.env.DEV && <ReactQueryDevtools initialIsOpen={false} />}
    </QueryClientProvider>
  );
}
