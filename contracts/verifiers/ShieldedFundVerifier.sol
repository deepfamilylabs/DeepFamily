// SPDX-License-Identifier: GPL-3.0
/*
    Copyright 2021 0KIMS association.

    This file is generated with [snarkJS](https://github.com/iden3/snarkjs).

    snarkJS is a free software: you can redistribute it and/or modify it
    under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    snarkJS is distributed in the hope that it will be useful, but WITHOUT
    ANY WARRANTY; without even the implied warranty of MERCHANTABILITY
    or FITNESS FOR A PARTICULAR PURPOSE. See the GNU General Public
    License for more details.

    You should have received a copy of the GNU General Public License
    along with snarkJS. If not, see <https://www.gnu.org/licenses/>.
*/

pragma solidity >=0.7.0 <0.9.0;

contract ShieldedFundVerifier {
    // Scalar field size
    uint256 constant r    = 21888242871839275222246405745257275088548364400416034343698204186575808495617;
    // Base field size
    uint256 constant q   = 21888242871839275222246405745257275088696311157297823662689037894645226208583;

    // Verification Key data
    uint256 constant alphax  = 16428432848801857252194528405604668803277877773566238944394625302971855135431;
    uint256 constant alphay  = 16846502678714586896801519656441059708016666274385668027902869494772365009666;
    uint256 constant betax1  = 3182164110458002340215786955198810119980427837186618912744689678939861918171;
    uint256 constant betax2  = 16348171800823588416173124589066524623406261996681292662100840445103873053252;
    uint256 constant betay1  = 4920802715848186258981584729175884379674325733638798907835771393452862684714;
    uint256 constant betay2  = 19687132236965066906216944365591810874384658708175106803089633851114028275753;
    uint256 constant gammax1 = 11559732032986387107991004021392285783925812861821192530917403151452391805634;
    uint256 constant gammax2 = 10857046999023057135944570762232829481370756359578518086990519993285655852781;
    uint256 constant gammay1 = 4082367875863433681332203403145435568316851327593401208105741076214120093531;
    uint256 constant gammay2 = 8495653923123431417604973247489272438418190587263600148770280649306958101930;
    uint256 constant deltax1 = 1601651521991687238531003870844253453973922135535400580610901358157502150272;
    uint256 constant deltax2 = 7953310921780246247617942667413149611788905378123857271855703732081700898086;
    uint256 constant deltay1 = 18453226592342857283343622054765919392490781056246888369760227035548261052564;
    uint256 constant deltay2 = 12219240575383135571011801218945886601309505029693975655769005840702687532749;

    
    uint256 constant IC0x = 15641661510625508782657310325726101305915593852637169657100235575016183483770;
    uint256 constant IC0y = 7717916206698645474467374818245009971455395135816656612148874368099205744397;
    
    uint256 constant IC1x = 45961886584899420642414009770727954684784558459174081707462044611715265285;
    uint256 constant IC1y = 128513515983748300967873799553245005258287955052464558625933562396034070440;
    
    uint256 constant IC2x = 18025466279430007444479220496423874628347333882638463175351786889272519064580;
    uint256 constant IC2y = 8382726473484676680875370587966111862643658296710376770633965701637449580695;
    
    uint256 constant IC3x = 10033813221365720808630696041038133939166947674489495105243271841552280184965;
    uint256 constant IC3y = 455480713071888992688222525414161966668212070876899365869849294614378283592;
    
    uint256 constant IC4x = 20254338373098884333483346378082681029745375206678500413439560381634794965060;
    uint256 constant IC4y = 12816315408039689020590367169421642809817894932285398468756904550126971223402;
    
    uint256 constant IC5x = 20052444649769898445246214639109823884251144080701561183136481899827527016607;
    uint256 constant IC5y = 14925451969502057663207523816111407710790864590285847861988521730151151463828;
    
    uint256 constant IC6x = 14255203193834894544211011880193747866887386960139120391839030609774576262270;
    uint256 constant IC6y = 7635274814006001678962719209206891864186562913141249240055062269523370722477;
    
    uint256 constant IC7x = 20025765484861692346465756658476541695490419734920759314332670340025093652188;
    uint256 constant IC7y = 16179346484675329995144273118777589975865507536988144092236889926504508953195;
    
    uint256 constant IC8x = 14642605955713701016641898751858297035204132925708474305662730889614906136768;
    uint256 constant IC8y = 12138952643054694734412492416510139127645113337131646176846152294088529216666;
    
    uint256 constant IC9x = 15008309086213093258017427055793142962282726695608802434071990390295358656071;
    uint256 constant IC9y = 14420403815065850884262636113936272198297108654072005947525833713853714162286;
    
    uint256 constant IC10x = 14537430989986852013643443240921895062659839191903803603200833061331044614724;
    uint256 constant IC10y = 271696321726949114141123866632469701358111511761639174213838490465843849550;
    
    uint256 constant IC11x = 1539420553537080659196569796852697913887402545773479025954846801434194718898;
    uint256 constant IC11y = 2600953430600854290958255872443422122273863042109905993543885498452923243539;
    
    uint256 constant IC12x = 14066708350082252040932689805677418324884097054336115613774236813693527952311;
    uint256 constant IC12y = 15601392482064367206215206532960980008716448814587506887054485730222617191868;
    
    uint256 constant IC13x = 9487800606578497852760475487278898130205896928766783454866794796773957874281;
    uint256 constant IC13y = 10234455442351590064580262549883292825282889842457940736688537863740414996525;
    
    uint256 constant IC14x = 15715208519993260117753842398452520524978042303216370049204548771261415872956;
    uint256 constant IC14y = 16091146117459348362813414491439339159962948451453825220000121028237500152;
    
    uint256 constant IC15x = 9421862458701654357509110434465678464741901343497413312704476750272540370843;
    uint256 constant IC15y = 5473375397706619448743403004953262601209971071655437172334394352238491558865;
    
    uint256 constant IC16x = 2764285970350952368813040811046770289554694956410101126442663647156508083107;
    uint256 constant IC16y = 16874511703307393907367646281783414362572971397191401571069698716724187905574;
    
    uint256 constant IC17x = 13181536344384317266805375461008616873642328418371879466774661405756484833945;
    uint256 constant IC17y = 3349161124334892786618210869795504818196657560957662632780521499734217111031;
    
    uint256 constant IC18x = 10363720185614086408521728432944924519160203893752268324801116997273357009280;
    uint256 constant IC18y = 8148565491801226669617896709495228738521758748445804558301321712916290352004;
    
    uint256 constant IC19x = 12052827034715406839367990590912661502297153173139809763581214425555516623590;
    uint256 constant IC19y = 17917509448922527712737917975799049602014312812694209739592943324264710381742;
    
    uint256 constant IC20x = 14131998225525558384555141363339363915669102445019914172182655728403460392378;
    uint256 constant IC20y = 11657539674334862103395694193618695075343508872534259682672830741778266336155;
    
    uint256 constant IC21x = 9215420216003735818354187729370588080164519006573661041793493132544690904376;
    uint256 constant IC21y = 6860174104875840400786726800582114012021764255932751031280537489885029274021;
    
    uint256 constant IC22x = 10837014999575045242025721224680300999936758094368829417298567235950868043334;
    uint256 constant IC22y = 18272112672341986022025175590560709145458069481000404598909508025438905709287;
    
    uint256 constant IC23x = 7452008397318350678021716792768339131102233324838988074551344052905801024859;
    uint256 constant IC23y = 10247739962633421379668464125938214096052607060996437002263658350648674279223;
    
    uint256 constant IC24x = 15334226692899293859257857367693758277319805685159748066369056461169866902488;
    uint256 constant IC24y = 2416356402540159684578828081163888669219138098530360652504430517833747370421;
    
    uint256 constant IC25x = 10182487164908184982351815443849090871348875696472668219744860954427268187857;
    uint256 constant IC25y = 2059721385067046492762551410475745065155253391066714918710979481727091018719;
    
    uint256 constant IC26x = 20620395558405557464748480338024495153564755053484745742355607981275999149733;
    uint256 constant IC26y = 11812721305215043633648594989011575024154074324861069575158844240999387483391;
    
 
    // Memory data
    uint16 constant pVk = 0;
    uint16 constant pPairing = 128;

    uint16 constant pLastMem = 896;

    function verifyProof(uint[2] calldata _pA, uint[2][2] calldata _pB, uint[2] calldata _pC, uint[26] calldata _pubSignals) public view returns (bool) {
        assembly {
            function checkField(v) {
                if iszero(lt(v, r)) {
                    mstore(0, 0)
                    return(0, 0x20)
                }
            }
            
            // G1 function to multiply a G1 value(x,y) to value in an address
            function g1_mulAccC(pR, x, y, s) {
                let success
                let mIn := mload(0x40)
                mstore(mIn, x)
                mstore(add(mIn, 32), y)
                mstore(add(mIn, 64), s)

                success := staticcall(sub(gas(), 2000), 7, mIn, 96, mIn, 64)

                if iszero(success) {
                    mstore(0, 0)
                    return(0, 0x20)
                }

                mstore(add(mIn, 64), mload(pR))
                mstore(add(mIn, 96), mload(add(pR, 32)))

                success := staticcall(sub(gas(), 2000), 6, mIn, 128, pR, 64)

                if iszero(success) {
                    mstore(0, 0)
                    return(0, 0x20)
                }
            }

            function checkPairing(pA, pB, pC, pubSignals, pMem) -> isOk {
                let _pPairing := add(pMem, pPairing)
                let _pVk := add(pMem, pVk)

                mstore(_pVk, IC0x)
                mstore(add(_pVk, 32), IC0y)

                // Compute the linear combination vk_x
                
                g1_mulAccC(_pVk, IC1x, IC1y, calldataload(add(pubSignals, 0)))
                
                g1_mulAccC(_pVk, IC2x, IC2y, calldataload(add(pubSignals, 32)))
                
                g1_mulAccC(_pVk, IC3x, IC3y, calldataload(add(pubSignals, 64)))
                
                g1_mulAccC(_pVk, IC4x, IC4y, calldataload(add(pubSignals, 96)))
                
                g1_mulAccC(_pVk, IC5x, IC5y, calldataload(add(pubSignals, 128)))
                
                g1_mulAccC(_pVk, IC6x, IC6y, calldataload(add(pubSignals, 160)))
                
                g1_mulAccC(_pVk, IC7x, IC7y, calldataload(add(pubSignals, 192)))
                
                g1_mulAccC(_pVk, IC8x, IC8y, calldataload(add(pubSignals, 224)))
                
                g1_mulAccC(_pVk, IC9x, IC9y, calldataload(add(pubSignals, 256)))
                
                g1_mulAccC(_pVk, IC10x, IC10y, calldataload(add(pubSignals, 288)))
                
                g1_mulAccC(_pVk, IC11x, IC11y, calldataload(add(pubSignals, 320)))
                
                g1_mulAccC(_pVk, IC12x, IC12y, calldataload(add(pubSignals, 352)))
                
                g1_mulAccC(_pVk, IC13x, IC13y, calldataload(add(pubSignals, 384)))
                
                g1_mulAccC(_pVk, IC14x, IC14y, calldataload(add(pubSignals, 416)))
                
                g1_mulAccC(_pVk, IC15x, IC15y, calldataload(add(pubSignals, 448)))
                
                g1_mulAccC(_pVk, IC16x, IC16y, calldataload(add(pubSignals, 480)))
                
                g1_mulAccC(_pVk, IC17x, IC17y, calldataload(add(pubSignals, 512)))
                
                g1_mulAccC(_pVk, IC18x, IC18y, calldataload(add(pubSignals, 544)))
                
                g1_mulAccC(_pVk, IC19x, IC19y, calldataload(add(pubSignals, 576)))
                
                g1_mulAccC(_pVk, IC20x, IC20y, calldataload(add(pubSignals, 608)))
                
                g1_mulAccC(_pVk, IC21x, IC21y, calldataload(add(pubSignals, 640)))
                
                g1_mulAccC(_pVk, IC22x, IC22y, calldataload(add(pubSignals, 672)))
                
                g1_mulAccC(_pVk, IC23x, IC23y, calldataload(add(pubSignals, 704)))
                
                g1_mulAccC(_pVk, IC24x, IC24y, calldataload(add(pubSignals, 736)))
                
                g1_mulAccC(_pVk, IC25x, IC25y, calldataload(add(pubSignals, 768)))
                
                g1_mulAccC(_pVk, IC26x, IC26y, calldataload(add(pubSignals, 800)))
                

                // -A
                mstore(_pPairing, calldataload(pA))
                mstore(add(_pPairing, 32), mod(sub(q, calldataload(add(pA, 32))), q))

                // B
                mstore(add(_pPairing, 64), calldataload(pB))
                mstore(add(_pPairing, 96), calldataload(add(pB, 32)))
                mstore(add(_pPairing, 128), calldataload(add(pB, 64)))
                mstore(add(_pPairing, 160), calldataload(add(pB, 96)))

                // alpha1
                mstore(add(_pPairing, 192), alphax)
                mstore(add(_pPairing, 224), alphay)

                // beta2
                mstore(add(_pPairing, 256), betax1)
                mstore(add(_pPairing, 288), betax2)
                mstore(add(_pPairing, 320), betay1)
                mstore(add(_pPairing, 352), betay2)

                // vk_x
                mstore(add(_pPairing, 384), mload(add(pMem, pVk)))
                mstore(add(_pPairing, 416), mload(add(pMem, add(pVk, 32))))


                // gamma2
                mstore(add(_pPairing, 448), gammax1)
                mstore(add(_pPairing, 480), gammax2)
                mstore(add(_pPairing, 512), gammay1)
                mstore(add(_pPairing, 544), gammay2)

                // C
                mstore(add(_pPairing, 576), calldataload(pC))
                mstore(add(_pPairing, 608), calldataload(add(pC, 32)))

                // delta2
                mstore(add(_pPairing, 640), deltax1)
                mstore(add(_pPairing, 672), deltax2)
                mstore(add(_pPairing, 704), deltay1)
                mstore(add(_pPairing, 736), deltay2)


                let success := staticcall(sub(gas(), 2000), 8, _pPairing, 768, _pPairing, 0x20)

                isOk := and(success, mload(_pPairing))
            }

            let pMem := mload(0x40)
            mstore(0x40, add(pMem, pLastMem))

            // Validate that all evaluations ∈ F
            
            checkField(calldataload(add(_pubSignals, 0)))
            
            checkField(calldataload(add(_pubSignals, 32)))
            
            checkField(calldataload(add(_pubSignals, 64)))
            
            checkField(calldataload(add(_pubSignals, 96)))
            
            checkField(calldataload(add(_pubSignals, 128)))
            
            checkField(calldataload(add(_pubSignals, 160)))
            
            checkField(calldataload(add(_pubSignals, 192)))
            
            checkField(calldataload(add(_pubSignals, 224)))
            
            checkField(calldataload(add(_pubSignals, 256)))
            
            checkField(calldataload(add(_pubSignals, 288)))
            
            checkField(calldataload(add(_pubSignals, 320)))
            
            checkField(calldataload(add(_pubSignals, 352)))
            
            checkField(calldataload(add(_pubSignals, 384)))
            
            checkField(calldataload(add(_pubSignals, 416)))
            
            checkField(calldataload(add(_pubSignals, 448)))
            
            checkField(calldataload(add(_pubSignals, 480)))
            
            checkField(calldataload(add(_pubSignals, 512)))
            
            checkField(calldataload(add(_pubSignals, 544)))
            
            checkField(calldataload(add(_pubSignals, 576)))
            
            checkField(calldataload(add(_pubSignals, 608)))
            
            checkField(calldataload(add(_pubSignals, 640)))
            
            checkField(calldataload(add(_pubSignals, 672)))
            
            checkField(calldataload(add(_pubSignals, 704)))
            
            checkField(calldataload(add(_pubSignals, 736)))
            
            checkField(calldataload(add(_pubSignals, 768)))
            
            checkField(calldataload(add(_pubSignals, 800)))
            

            // Validate all evaluations
            let isValid := checkPairing(_pA, _pB, _pC, _pubSignals, pMem)

            mstore(0, isValid)
             return(0, 0x20)
         }
     }
 }
