import type { ReactElement } from "react";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ApiProvider } from "@/lib/api/ApiProvider";
import { createMockApiClient } from "@/lib/api/mockClient";
import type { ApiClient } from "@/lib/api/client";

/** A client with no backend behind it, with any slice replaced by the test's own fake. */
export function makeClient(overrides: Partial<ApiClient> = {}): ApiClient {
  return { ...createMockApiClient(), ...overrides };
}

export function renderWithApi(ui: ReactElement, client: ApiClient = makeClient(), route = "/") {
  return render(
    <ApiProvider client={client}>
      <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
    </ApiProvider>,
  );
}
