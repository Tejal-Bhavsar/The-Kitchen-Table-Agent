import { Site } from "./site";

export { metadata } from "./site";

export default function Home() {
  return (
    <Site>
      <h1>Fences built right, across central Ohio</h1>
      <p>
        Buckeye Fence Co installs wood, vinyl, aluminum and chain-link fencing for homes in Columbus and the
        surrounding towns. Our six install crews are out every day from April through November, and we take on
        around forty new estimate requests a month.
      </p>
      <h2>What we build</h2>
      <ul>
        <li>Privacy and picket fences in cedar and vinyl</li>
        <li>Aluminum pool fencing that meets code</li>
        <li>Chain-link for yards, dogs and back lots</li>
        <li>Gates, repairs and storm-damage replacement</li>
      </ul>
      <p>Most installs finish in one or two days.</p>
    </Site>
  );
}
