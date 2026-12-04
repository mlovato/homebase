/**
 * @jest-environment jsdom
 */
import React from "react";
import { render, screen } from "@testing-library/react";
import { StatusDot } from "./StatusDot";

describe("StatusDot", () => {
  it("shows online when status is up", () => {
    render(<StatusDot status="up" />);
    expect(screen.getByRole("status")).toHaveAttribute("aria-label", "online");
  });

  it("shows offline when status is down", () => {
    render(<StatusDot status="down" />);
    expect(screen.getByRole("status")).toHaveAttribute("aria-label", "offline");
  });

  it("shows checking when status is unknown", () => {
    render(<StatusDot status="unknown" />);
    expect(screen.getByRole("status")).toHaveAttribute(
      "aria-label",
      "checking",
    );
  });
});

describe("dot sizing", () => {
  it("renders dot span as inline-block so width and height apply", () => {
    render(<StatusDot status="up" />);
    expect(screen.getByRole("status")).toHaveClass("inline-block");
  });
});

describe("showAlt prop", () => {
  it("does not render alt pill by default", () => {
    render(<StatusDot status="up" />);
    expect(screen.queryByLabelText(/alternative url/i)).not.toBeInTheDocument();
  });

  it("renders alt pill when showAlt is true", () => {
    render(<StatusDot status="up" showAlt />);
    expect(screen.getByLabelText(/alternative url/i)).toBeInTheDocument();
  });

  it("shows green dot alongside alt pill when alt url is up", () => {
    render(<StatusDot status="up" showAlt />);
    expect(screen.getByRole("status")).toHaveAttribute("aria-label", "online");
    expect(screen.getByLabelText(/alternative url/i)).toBeInTheDocument();
  });

  it("shows red dot alongside alt pill when alt url is down", () => {
    render(<StatusDot status="down" showAlt />);
    expect(screen.getByRole("status")).toHaveAttribute("aria-label", "offline");
    expect(screen.getByLabelText(/alternative url/i)).toBeInTheDocument();
  });
});
