import portrait from "../../../assets/popbot/poppbot-new.jpg";

/** The Popp Bot portrait. The old ring mark is not drawn. */
export function Emblem({ className = "" }: { className?: string }) {
  return <img src={portrait} alt="" className={`popp-portrait ${className}`} />;
}
