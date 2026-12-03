import base from "@technova/config/eslint";

export default [...base, { ignores: ["test/fixtures/**", "figma/**", "demo/**"] }];
