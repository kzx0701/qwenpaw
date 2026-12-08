import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MCPHeaderRows } from "./MCPHeaderRows";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const initial = { Authorization: "Bearer ****" };

function Harness({ value: start = {} }: { value?: Record<string, string> }) {
  const [value, setValue] = useState(start);
  return (
    <>
      <MCPHeaderRows value={value} onChange={setValue} />
      <output data-testid="headers">{JSON.stringify(value)}</output>
    </>
  );
}

const headersOf = () =>
  JSON.parse(screen.getByTestId("headers").textContent ?? "{}") as Record<
    string,
    string
  >;

const nameInput = (index = 1) =>
  screen.getByRole("combobox", { name: `mcp.form.headerName ${index}` });

describe("MCP header rows", () => {
  it("starts empty and only renders a row after adding one", () => {
    render(<Harness />);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(headersOf()).toEqual({});

    fireEvent.click(screen.getByRole("button", { name: "mcp.form.addHeader" }));
    expect(nameInput()).toBeVisible();
    expect(screen.getByLabelText("mcp.form.headerValue 1")).toHaveValue("");
    expect(headersOf()).toEqual({});
  });

  it("renders stored headers and reports edited values", () => {
    render(<Harness value={initial} />);
    expect(screen.getByLabelText("mcp.form.headerValue 1")).toHaveValue(
      "Bearer ****",
    );

    fireEvent.change(screen.getByLabelText("mcp.form.headerValue 1"), {
      target: { value: "Bearer secret" },
    });
    expect(headersOf()).toEqual({ Authorization: "Bearer secret" });
  });

  it("keeps a new row while its name is still being typed", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "mcp.form.addHeader" }));
    const name = nameInput();
    fireEvent.change(name, { target: { value: "X-API-Key" } });
    expect(headersOf()).toEqual({ "X-API-Key": "" });
    expect(name).toHaveValue("X-API-Key");
  });

  it("drops the header once its row is removed", () => {
    render(<Harness value={initial} />);
    fireEvent.click(screen.getByRole("button", { name: "common.delete 1" }));
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(headersOf()).toEqual({});
  });
});
