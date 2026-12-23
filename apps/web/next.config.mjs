export default {
  devIndicators: false,
  poweredByHeader: false,
  transpilePackages: ["@ssa/db", "@ssa/domain", "@ssa/contracts", "@ssa/stellar"],
  serverExternalPackages: ["@prisma/client", "@prisma/adapter-pg", "@stellar/stellar-sdk", "pg"]
};
