// Registers chai-as-promised for `rejectedWith` (Hardhat tests get it from hardhat-chai-matchers).
import * as chai from "chai";
import chaiAsPromised from "chai-as-promised";
chai.use(chaiAsPromised);
