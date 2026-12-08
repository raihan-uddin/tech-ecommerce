# Product names: ERP names in the shop's pattern (issue 765)

Generated 7 Dec 2026 from the ERP (`tmebd_prod`) with the loader on the issue 765 branch. **Before** is the same run on `main`. Only names that came from the ERP change; owner overrides and checked research names are untouched. The ERP name stays in `erp_name` and the import report.

- Published products: 1168
- Names changed: 354
- Product URLs changed: 57 (only products without a model number take their URL from the name; the store is not live, so no redirects are needed)

**To review:** a wrong name is fixed with a `name` row in `clients/tmebd/import/overrides.csv` (ERP id, `name`, the right name). ERP typos ("Oudtoor", "Spliter", "Inchi") are not corrected by the rules: list them there too.

## Names that changed

| ERP id | Before | After |
|---:|---|---|
| 17 | HARD DISK 500 GB | Hard Disk 500 GB |
| 18 | JOVISION JVS-A816-HYC 2MP FULL-COLOR BULLET HD CAMERA | Jovision JVS-A816-HYC 2MP Full-Color Bullet HD Camera |
| 25 | DH-HAC-HDW1200RP | Dahua DH-HAC-HDW1200RP HD Analog Camera |
| 30 | JOVISION JVS-A836-HYC 2MP FULL-COLOR DOME HD CAMERA | Jovision JVS-A836-HYC 2MP Full-Color Dome HD Camera |
| 31 | JOVISION JVS-A835-YWC 2.0MP HD ANALOG INDOOR CAMERA | Jovision JVS-A835-YWC 2.0MP HD Analog Indoor Camera |
| 32 | JOVISION JVS-A815-YWC 2.0MP HD ANALOG BULLET | Jovision JVS-A815-YWC 2.0MP HD Analog Bullet |
| 33 | JVS-H930E JOVISION 3MP WI-FI TWO-WAY TALK PAN/TILT IP CAMERA | Jovision JVS-H930E 3MP Wi-Fi Two-Way Talk Pan/Tilt IP Camera |
| 34 | UTP CAT 6 D-LINK | D-Link UTP Cat 6 |
| 44 | HIKVISION DS-2CE56D0T-IRP/ECO (2.0MP) DOME CC CAMERA | Hikvision DS-2CE56D0T-IRP/ECO (2.0MP) Dome CC Camera |
| 46 | HIKVISION DS-2CE16D0T-IRP/ECO 2.0MP BULLET CC CAMERA | Hikvision DS-2CE16D0T-IRP/ECO 2.0MP Bullet CC Camera |
| 51 | TVT TD-7420TS2L 2MP HD ANALOG IR BULLET CAMERA | TVT TD-7420TS2L 2MP HD Analog IR Bullet Camera |
| 52 | TVT TD-7520TS2S (D/IR1) 2MP HD ANALOG IR DOME CAMER | TVT TD-7520TS2S (D/IR1) 2MP HD Analog IR Dome Camer |
| 63 | WD HARD DISK 2 TB | Western Digital Hard Disk 2 TB |
| 65 | CANLEEN CT-770 | Canleen CT-770 |
| 127 | JOVISION XVR | Jovision XVR |
| 139 | HDD WESTERN DIGITAL 4 TB | Western Digital HDD 4 TB |
| 153 | TP-LINK MESH WIFI ROUTER | TP-Link Mesh Wi-Fi Router |
| 188 | NVR JOVISION 16 CHANNEL, 2 SATA JVS-ND6016-D2/R3/UP TO 5MP | Jovision NVR 16 Channel, 2 SATA JVS-ND6016-D2/R3/UP to 5MP |
| 189 | DH-HAC-HDW1200CLQP-LED | Dahua DH-HAC-HDW1200CLQP-LED HD Analog Camera |
| 215 | WIRELESS MOUSE S9000 | Wireless Mouse S9000 |
| 265 | APOLLO UPS | Apollo UPS |
| 334 | F&D 4.1 MULTIMEDIA SPEAKER | F&D 4.1 Multimedia Speaker |
| 370 | HII-POWER 19" LED MONITOR | Hii-Power 19" LED Monitor |
| 371 | HI-POWER 17'' LED MONITOR | Hi-Power 17'' LED Monitor |
| 404 | MIXER APLIFIER AYZO – A-BT-4Z-680WATTS UAE – 1 UNIT | Ayzo Mixer Aplifier A-BT-4Z-680WATTS UAE – 1 Unit |
| 406 | TP LINK 8 PORT SWITCH | TP-Link 8 Port Switch |
| 408 | SPEAKER, MODEL: WS-5, CAPACITY: 30 WATT BRAND: AYZO MADE IN UAE | Ayzo Speaker, Model: WS-5, Capacity: 30 Watt Brand: Made in UAE |
| 409 | SPEAKER, MODEL: WS-MT-5, CAPACITY: 30 WATT BRAND: AYZO MADE IN UAE | Ayzo Speaker, Model: WS-MT-5, Capacity: 30 Watt Brand: Made in UAE |
| 534 | DAHUA UTP CAT 6 | Dahua UTP Cat 6 |
| 546 | TOSHIBA 8TB HARD DRIVE | Toshiba 8TB Hard Drive |
| 547 | DAHUA SSD 128 GB | Dahua SSD 128 GB |
| 548 | TOSHIBA 1TB HARD DRIVE | Toshiba 1TB Hard Drive |
| 552 | 6 TB HARD DISK WD | Western Digital 6 TB Hard Disk |
| 553 | HIKVISION UTP CAT 6 CABLE GREY | Hikvision UTP Cat 6 Cable Grey |
| 570 | DAHUA USB FLASH DRIVE | Dahua USB Flash Drive |
| 571 | HIKVISION MICRO SD 128 GB | Hikvision Micro SD 128 GB |
| 572 | TP-LINK 300MBPS WIRELESS N ROUTER | TP-Link 300Mbps Wireless N Router |
| 574 | DTECH HDMI CABLE 30 METER | D-Tech HDMI Cable 30 Meter |
| 575 | DTECH HDMI CABLE 20 METER | D-Tech HDMI Cable 20 Meter |
| 578 | DAHUA ADAPTER | Dahua Adapter |
| 581 | PENTANIK DUAL GLASS ANDROID 32 INCH SMART TV | Pentanik Dual Glass Android 32 Inch Smart TV |
| 585 | DAHUA LED MONITOR 22'' | Dahua LED Monitor 22'' |
| 586 | 650 VA APOLLO UPS | Apollo 650 VA UPS |
| 588 | 1200 VA APOLLO UPS | Apollo 1200 VA UPS |
| 603 | IMOU 3MP WIRELESS PTZ BULB CAMERA | Imou 3MP Wireless PTZ Bulb Camera |
| 604 | IMOU 300MBPS WIFI ROUTER | Imou 300Mbps Wi-Fi Router |
| 605 | IMOU AC1200 DUAL-BRAND WIFI SMART ROUTER | Imou AC1200 Dual-Brand Wi-Fi Smart Router |
| 606 | ZKTECO LM-2802 ELECTROMAGNETIC LOCK | ZKTeco LM-2802 Electromagnetic Lock |
| 613 | DELL MOUSE | Dell Mouse |
| 636 | TOSHIBA HARD DISK 2 TB | Toshiba Hard Disk 2 TB |
| 641 | JOVISION 16CH 1080N 5-IN-1 XVR | Jovision 16CH 1080N 5-IN-1 XVR |
| 642 | HELLOTEL TS-250 | Hellotel TS-250 |
| 644 | IKE 16 PORT PABX MACHINE | IKE 16 Port PABX Machine |
| 649 | TOSHIBA 4 TB HDD | Toshiba 4 TB HDD |
| 653 | 6 TB HARD DISK WD | Western Digital 6 TB Hard Disk |
| 659 | HIKVISION DS-7732NI-K4 32CH NVR | Hikvision DS-7732NI-K4 32CH NVR |
| 663 | D-LINK AC1200 MU-MIMO WI-FI GIGABIT ROUTER | D-Link AC1200 MU-MIMO Wi-Fi Gigabit Router |
| 667 | DINTEK 24PORT PATCH PANEL WITH CAT-6 MODULE | Dintek 24-Port Patch Panel with CAT-6 Module |
| 679 | DINTEK FACE PLATE | Dintek Face Plate |
| 680 | DINTEK CAT-6 MODULE | Dintek CAT-6 Module |
| 682 | ONV-H3024 24 PORT FULL GIGA SWITCH | ONV H3024 24 Port Full Giga Switch |
| 685 | ADP OUT DOOR CAT 6 CABLE | ADP Out Door Cat 6 Cable |
| 689 | ZKTECO BIO SOFTWARE WITH LICENSE | ZKTeco Bio Software with License |
| 690 | UNV CAT 6 CABLE | Uniview Cat 6 Cable |
| 695 | ADP CAT 5 CABLE | ADP Cat 5 Cable |
| 696 | ADP CAT 6 CABLE GREY | ADP Cat 6 Cable Grey |
| 714 | DAHUA SSD 256 GB | Dahua SSD 256 GB |
| 721 | MAPESEN 8 CHANNEL XVR-HLM8108S-S1 | Mapesen 8 Channel XVR-HLM8108S-S1 |
| 723 | ZKTECO G3 FINGER & RFID EXIT READER | ZKTeco G3 Finger & RFID Exit Reader |
| 725 | PCV V19CW 19-INCH LED WIDE MONITOR (BLACK) SIZE 19 INCH | PCV V19CW 19-Inch LED Wide Monitor (Black) Size 19 Inch |
| 728 | DAHUA SSD 128 GB NVME | Dahua SSD 128 GB NVMe |
| 730 | KSTAR HP930C 3KVA ONLINE UPS | K-Star HP930C 3KVA Online UPS |
| 731 | JVS-N913-YWS-PE | Jovision JVS-N913-YWS-PE IP Camera |
| 741 | 128 GB JOVISION MEMORY CARD | Jovision 128 GB Memory Card |
| 743 | LOGITECH WIRELESS MOUSE | Logitech Wireless Mouse |
| 744 | TPLINK HDMI CABLE 1.5 M | TP-Link HDMI Cable 1.5 M |
| 747 | CABLE DLINK CAT-6 GRAY NETWORK CABLE 3 METER | D-Link Cable CAT-6 Gray Network Cable 3 Meter |
| 748 | CABLE DLINK CAT-6 GRAY NETWORK CABLE 5 METER | D-Link Cable CAT-6 Gray Network Cable 5 Meter |
| 750 | A4 TECH KEYBOARD | A4Tech Keyboard |
| 751 | CONNECTOR TP LINK CRYSTAL HEAD | TP-Link Connector Crystal Head |
| 763 | TOSHIBA 10 TB HARD DRIVE | Toshiba 10 TB Hard Drive |
| 767 | MC D-LINK 100/10MBPS | D-Link Mc 100/10MBPS Network Switch |
| 769 | FACEPLATE DUAL PORT D-LINK | D-Link Faceplate Dual Port Network Switch |
| 770 | MODULAR D-LINK | D-Link Modular Network Switch |
| 771 | CONNECTOR TP LINK 1000 PCS | TP-Link Connector 1000 Pcs |
| 772 | AYZO 10W CULLUM SPEAKER | Ayzo 10W Cullum Speaker |
| 783 | NETWORKING CABLE D-LINK CAT-6 305M 24AWG COIL #NCB-C6UORGR-305/INX COLOUR-GRAY | D-Link Networking Cable CAT-6 305M 24AWG Coil #NCB-C6UORGR-305/INX Colour-Gray |
| 791 | HIKVISION 305 M UTP CAT6 NETWORK CABLE DS-1LN6UZCO | Hikvision 305 M UTP CAT6 Network Cable DS-1LN6UZCO |
| 792 | IKE 8 PORT PABX MACHIN | IKE 8 Port PABX Machin |
| 793 | INTERCOM SET TS-500 | Intercom Set TS-500 |
| 797 | DH-IPC1230S1-A-S5 | Dahua DH-IPC1230S1-A-S5 IP Camera |
| 799 | 1TB HARD DISK WD | Western Digital 1TB Hard Disk |
| 801 | DETCH USB HUB 3.0 | D-Tech USB Hub 3.0 |
| 802 | DETECH GIGABIT LAN CARD | D-Tech Gigabit LAN Card |
| 804 | JOVISION BOX ADAPTER | Jovision Box Adapter |
| 805 | JOVISION 64 GB MEMORY | Jovision 64 GB Memory |
| 809 | SEAGATE SKYHAWK 4TB SURVEILLANCE HARD DRIVE | Seagate Skyhawk 4TB Surveillance Hard Drive |
| 811 | TOTEN 6 U SERVER RACK | Toten 6 U Server Rack |
| 813 | UAC-T114-AF28G-W | Uniview UAC-T114-AF28G-W HD Analog Camera |
| 814 | ELINK-EL204H 4-PORT POE SWITCH | E-Link EL204H 4-Port PoE Switch |
| 815 | 8-PORT POE SWITCH UP LINK GIGA | 8-Port PoE Switch Up Link Giga |
| 819 | DTECH DT-7073 HDMI EXTENDER 50 METER | D-Tech DT-7073 HDMI Extender 50 Meter |
| 832 | KEYBOARD (LAPTOP) LENOVO 320-13 LAPTOP | Lenovo Keyboard (Laptop) 320-13 Laptop |
| 838 | D-LINK GIGABIT FIBER MEDIA CONVERTER S/A-S/B | D-Link Gigabit Fiber Media Converter S/a-S/B |
| 840 | UTP CAT6 B-LINK OUTDOOR CABLE | B-Link UTP CAT6 Outdoor Cable |
| 845 | HIKVISION DS-2CD1347G2-LIU 4 MP COLORVU MD 2.0 FIXED TURRET NETWORK CAMERA | Hikvision DS-2CD1347G2-LIU 4 MP ColorVu MD 2.0 Fixed Turret Network Camera |
| 846 | PCV V17CW 17-INCH LED WIDE MONITOR (BLACK) SIZE 19 INCH | PCV V17CW 17-Inch LED Wide Monitor (Black) Size 19 Inch |
| 848 | HELLOTEL TS-500 PLUS | Hellotel TS-500 Plus |
| 850 | UNIVIEW 2MP AUDIO FULL COLOR DOME NETWORK CAMERA | Uniview 2MP Audio Full Color Dome Network Camera |
| 851 | UNIVIEW 2MP AUDIO FULL COLOR BULLET NETWORK CAMERA | Uniview 2MP Audio Full Color Bullet Network Camera |
| 855 | PROSPECT 85A BLACK CHINA TONER CARTRIDGE | Prospect 85A Black China Toner Cartridge |
| 856 | PROSPECT 80A BLACK CHINA TONER CARTRIDGE | Prospect 80A Black China Toner Cartridge |
| 858 | TRUST 26A BLACK CHINA TONER CARTRIDGE | Trust 26A Black China Toner Cartridge |
| 863 | UNIVIEW UAC-B114-F40G | Uniview UAC-B114-F40G HD Analog Camera |
| 865 | MC D-LINK GIGABIT | D-Link Mc Gigabit Network Switch |
| 870 | D-LINK 1METER CAT-6 PATCH CORD | D-Link 1 Meter CAT-6 Patch Cord |
| 871 | ORAIMO HEADPHON | Oraimo Headphon |
| 873 | GIGASONIC 17" MONITOR | Gigasonic 17" Monitor |
| 874 | UNIVIEW UNIARCH UHO-S2E 2MP SMART PT IP CAMERA | Uniview Uniarch UHO-S2E 2MP Smart PT IP Camera |
| 876 | UNV 24 INCHI MONITOR | Uniview 24 Inchi Monitor |
| 877 | PENTANIK 43 INCH DG ANDROID TV | Pentanik 43 Inch Dg Android TV |
| 882 | GIGASONIC 20" MONITOR | Gigasonic 20" Monitor |
| 883 | GIGASONIC KEYBOARD | Gigasonic Keyboard |
| 884 | TOSHIBA 500 GB HARD DRIVE | Toshiba 500 GB Hard Drive |
| 887 | UNIVIEW IPC6424SR-X25-VF 4MP 25X PTZ DOME NETWORK CAMERA | Uniview IPC6424SR-X25-VF 4MP 25X PTZ Dome Network Camera |
| 891 | NET-LINK CAT 6 OUT DOOR CABLE | Net-Link Cat 6 Out Door Cable |
| 897 | 1000VA UPS K STAR | K-Star 1000VA UPS |
| 899 | CUDY 4G N300 ROUTER | Cudy 4G N300 Router |
| 901 | IKE 24 PORT PABX MACHINE | IKE 24 Port PABX Machine |
| 902 | HELLOTEL TS-150 | Hellotel TS-150 |
| 903 | PANASONIC MASTER PHONE TS-7730 | Panasonic Master Phone TS-7730 |
| 906 | JOVISION 256 GB MEMORY | Jovision 256 GB Memory |
| 910 | INNOVTECH LED MONITOR 18.5" | Innovtech LED Monitor 18.5" |
| 911 | 1200 VA UPS K-STAR | K-Star 1200 VA UPS |
| 922 | TRUST PRINT TONER MLT-D101L | Trust Print Toner MLT-D101L |
| 923 | DTECH HDMI SPLITER 4K*2K 2 PORT DT-7142 | D-Tech HDMI Spliter 4K*2K 2 Port DT-7142 |
| 935 | PC POWER 23.8 INCH IPS WHIT GAMING MONITOR | PC Power 23.8 Inch IPS Whit Gaming Monitor |
| 936 | PC POWER MINI UPS | PC Power Mini UPS |
| 937 | DTECH 5M VGZ CABLE | D-Tech 5M Vgz Cable |
| 939 | HIKVISION VIDEO BALUN | Hikvision Video Balun |
| 941 | TOTEN 32U 600 X 600 X 1600 MM SERVER RACK | Toten 32U 600 X 600 X 1600 Mm Server Rack |
| 947 | DTECH USB EXTENSION CABLE 2.0 DT-5037 10 METER | D-Tech USB Extension Cable 2.0 DT-5037 10 Meter |
| 948 | DTECH VGA CABLE M-M DT-V005 10M | D-Tech VGA Cable M-M DT-V005 10M |
| 949 | TP-LINK USB 2.0 PINTER CABLE 1.5M | TP-Link USB 2.0 Pinter Cable 1.5M |
| 951 | UNV IPC2122LB-ASF40-EZG | Uniview IPC2122LB-ASF40-EZG IP Camera |
| 952 | UNV IPC3612LB-ASF28-EZG | Uniview IPC3612LB-ASF28-EZG IP Camera |
| 953 | EXCELLTEL 48 PORT PABX MACHINE | Excelltel 48 Port PABX Machine |
| 963 | PCV V22CW 22-INCH LED WIDE MONITOR (BLACK) SIZE 22 INCH | PCV V22CW 22-Inch LED Wide Monitor (Black) Size 22 Inch |
| 976 | NET-LINK CAT 6 CABLE INDOOR GRAY | Net-Link Cat 6 Cable Indoor Gray |
| 984 | NET-LINK CAT 6 CABLE INDOOR BLACK | Net-Link Cat 6 Cable Indoor Black |
| 986 | PANASONIC KX-T7786MX | Panasonic KX-T7786MX |
| 989 | SEAGATE 2TB SURVEILLANCE HARD DRIVE | Seagate 2TB Surveillance Hard Drive |
| 991 | TRUE TRUST 166A BLACK LASER TONER CARTRIDGE | Trust True 166A Black Laser Toner Cartridge |
| 996 | TX-20 PRO | TX-20 Pro |
| 997 | TX-10 PRO | TX-10 Pro |
| 999 | GIGA LINK 8 PORT POE SWITCH | Giga Link 8 Port PoE Switch |
| 1000 | GIGA LINK 8 PORT POE SWITCH WITH 2 UPLINK GIGA | Giga Link 8 Port PoE Switch with 2 Uplink Giga |
| 1001 | GIGA LINK 4 PORT POE SWITCH | Giga Link 4 Port PoE Switch |
| 1002 | GIGA LINK 16 PORT POE SWITCH | Giga Link 16 Port PoE Switch |
| 1006 | PANASONIC KX-TS101MX | Panasonic KX-TS101MX |
| 1015 | PC POWER NETWORKING CABLE CAT-6 GRAY COLOR | PC Power Networking Cable CAT-6 Gray Color |
| 1016 | PC POWER NETWORKING CABLE CAT-6 ORANGE COLOR | PC Power Networking Cable CAT-6 Orange Color |
| 1018 | IP CAMERA TVT | TVT IP Camera |
| 1019 | PANASONIC KX-T7705MX | Panasonic KX-T7705MX |
| 1022 | DAHUA 8-PORT 3008 UNMANAGED ETHERNET SWITCH | Dahua 8-Port 3008 Unmanaged Ethernet Switch |
| 1024 | PANASONIC TCS-101 | Panasonic TCS-101 |
| 1025 | HUAWEI SIM TELEPHONE F316 | Huawei SIM Telephone F316 |
| 1030 | GIGA LINK 8 PORT POE GIGA SWITCH WITH FULL GIGA | Giga Link 8 Port PoE Giga Switch with Full Giga |
| 1032 | D-LINK RJ45 CONNECTOR | D-Link RJ45 Connector |
| 1036 | INNOVTECH LED MONITOR 22" | Innovtech LED Monitor 22" |
| 1037 | PENTANIK 24 INCHI SMART ANDROID | Pentanik 24 Inchi Smart Android Monitor |
| 1043 | NSW2020-16T1GT1GC-POE-INM | Uniview NSW2020-16T1GT1GC-POE-INM PoE Switch |
| 1049 | UNIVIEW 32CH (8XSATA, ANR, UP TO 16MP RECORD) SMART NVR # NVR NVR508-32 | Uniview 32CH (8XSATA, Anr, Up to 16MP Record) Smart NVR # NVR NVR508-32 |
| 1050 | PENTANIK 24 INCHI BASIC TV 24DN18 | Pentanik 24 Inchi Basic TV 24DN18 |
| 1052 | SONY ANDROID TV | Sony Android TV |
| 1059 | F & D 2.1 MULTIMEDIA SPEAKER F201X | F&D 2.1 Multimedia Speaker F201X |
| 1060 | HIKVISION 4 CH XVR 5MP 7104HQHI | Hikvision 4 CH XVR 5MP 7104HQHI |
| 1061 | PC POWER BOX ADAPTER | PC Power Box Adapter |
| 1065 | APACER 2.5'' SATA SSD 128GB | Apacer 2.5'' SATA SSD 128GB |
| 1069 | DELI POWER STRIP 6 POINT | Deli Power Strip 6 Point |
| 1073 | HUAWEI SIM TELEPHONE DUAL SIM | Huawei SIM Telephone Dual SIM |
| 1075 | ZKTECO 8.0 SOFTWARE LICENSE FOR 5 DEVICE | ZKTeco 8.0 Software License for 5 Device |
| 1076 | ZKTECO 8.0 SOFTWARE LICENSE FOR 10 DEVICE | ZKTeco 8.0 Software License for 10 Device |
| 1078 | GIGA LINK 16 PORT POE SWITCH FULL GIGA | Giga Link 16 Port PoE Switch Full Giga |
| 1079 | DS-2CD1027G2H-LIU | Hikvision DS-2CD1027G2H-LIU IP Camera |
| 1082 | 4 PORT GIGA LINK RR-GM41D FULL GIGA | Giga Link 4 Port RR-GM41D Full Giga PoE Switch |
| 1083 | GIGA-LINK 64GB MEMORY CARD | Giga Link 64GB Memory Card |
| 1084 | GIGA-LINK 128GB MEMORY CARD | Giga Link 128GB Memory Card |
| 1094 | TONER PROSPECT ML111S | Prospect Toner ML111S |
| 1095 | PRINTER ACCESSORIES SAMSUNG 2070 POWER SUPPLY | Samsung Printer Accessories 2070 Power Supply |
| 1099 | BRB CAT-6 FULL COPPER UTP CABLE | BRB CAT-6 Full Copper UTP Cable |
| 1113 | DH-IPC-HFW1230V-A-14-B 2MP BULLET | Dahua DH-IPC-HFW1230V-A-14-B 2MP Bullet |
| 1114 | PC POWER 12V 8.5AH UPS BATTERY | PC Power 12V 8.5Ah UPS Battery |
| 1116 | GIGASONIC 19" MONITOR | Gigasonic 19" Monitor |
| 1118 | GIGA LINK 16 PORT POE SWITCH UP LINK GIGA | Giga Link 16 Port PoE Switch Up Link Giga |
| 1122 | PENTANIK FT32DE1 SMART 32'' HD SMART LED TV | Pentanik FT32DE1 Smart 32'' HD Smart LED TV |
| 1127 | DTECH 10M HDMI CABLE | D-Tech 10M HDMI Cable |
| 1132 | PC POWER NETWORKING CABLE CAT-6 OUT DOOR | PC Power Networking Cable CAT-6 Out Door |
| 1134 | PC POWER NETWORKING CABLE CAT-6 BLACK | PC Power Networking Cable CAT-6 Black |
| 1137 | SAMSUNG ESSENTIAL MONITOR | Samsung Essential Monitor |
| 1138 | E-LINK 16 PORT POE SWITCHES | E-Link 16 Port PoE Switches PoE Switch |
| 1143 | HIKVISION 22 INCH. DS-D5022F2-CBD | Hikvision 22 Inch. DS-D5022F2-CBD Monitor |
| 1144 | SMART MANAGED SWITCH \| DS-3E1510-EI/M | Hikvision Smart Managed Switch \| DS-3E1510-EI/M |
| 1147 | DTECH HDMI CABEL 30M | D-Tech HDMI Cabel 30M |
| 1152 | DS-7108HGHI-ECO/M1 DVR 8CH | Hikvision DS-7108HGHI-ECO/M1 DVR 8CH |
| 1158 | POWER STRIP SPEED MTS-B545 3M 2PIN ROUND 4PORT | Power Strip Speed MTS-B545 3M 2PIN Round 4-Port |
| 1160 | POWER STRIP SPEED MTS-K145 3M 2ROUND PIN 4PORT | Power Strip Speed MTS-K145 3M 2ROUND Pin 4-Port |
| 1161 | E-LINK 8 PORT POE SWITCHES | E-Link 8 Port PoE Switches PoE Switch |
| 1164 | DS-2CD1123G2-LIU | Hikvision DS-2CD1123G2-LIU IP Camera |
| 1168 | NEXAKEY EM-280KG ELECTROMAGNETIC LOCK | Nexakey EM-280KG Electromagnetic Lock |
| 1174 | DS-2CE16D0T-IRP/ECO 2MP BULLET CAMERA | Hikvision DS-2CE16D0T-IRP/ECO 2MP Bullet Camera |
| 1184 | PANASONIC DISPLAY SET TS-500SP | Panasonic Display Set TS-500SP |
| 1190 | GIGA LINK 8 PORT POE GIGA SWITCH | Giga Link 8 Port PoE Giga Switch |
| 1193 | NEXAKEY 12V 5A DVR ADAPTOR | Nexakey 12V 5A DVR Adaptor |
| 1198 | D-LINK CABLE TESTER | D-Link Cable Tester |
| 1199 | IKE 48 LINE PABX & INTERCOM SYSTEM | IKE 48 Line PABX & Intercom System |
| 1202 | PATRIOT 1TB NVME SSD | Patriot 1TB NVMe SSD |
| 1204 | E-LINK FULL GIGA 8POE+2UPLINK NETWORKING POE SWITCH | E-Link Full Giga 8POE+2UPLINK Networking PoE Switch |
| 1217 | DTECH 15M HDMI CABLE | D-Tech 15M HDMI Cable |
| 1219 | ADATA DDR-3 4 GB RAM | Adata DDR-3 4 GB RAM |
| 1223 | DTECH DT-5036A USB LAN CONVERTER USB TO ETHERNET ADAPTER | D-Tech DT-5036A USB LAN Converter USB to Ethernet Adapter |
| 1224 | ADATA DDR-3 8GB RAM | Adata DDR-3 8GB RAM |
| 1226 | E-LINK FULL GIGA 16POE+2UPLINK NETWORKING POE SWITCH | E-Link Full Giga 16POE+2UPLINK Networking PoE Switch |
| 1228 | E-LINK 24 PORT POE SWITCH | E-Link 24 Port PoE Switch |
| 1230 | EZVIZ 8 CH WERELESS NVR | EZVIZ 8 CH Wereless NVR |
| 1235 | UNIVIEW MW3222-XS BRODERLESS 22INCH MONITOR | Uniview MW3222-XS Broderless 22INCH Monitor |
| 1241 | ALIMOTO 128 SSD | Alimoto 128 SSD |
| 1252 | MEARI V1 3MP OUTDOOR 4G PTZ CAMERA WITH BATTERY & SOLAR PANEL | Meari V1 3MP Outdoor 4G PTZ Camera with Battery & Solar Panel |
| 1257 | NEXAKEY 8 PORT SMART POE SWITCH | Nexakey 8 Port Smart PoE Switch |
| 1258 | PRINTER ACCESSORIES CANON/HP-6030 PRINTER DELIVERY UNIT | Canon Printer Accessories CANON/HP-6030 Printer Delivery Unit |
| 1267 | HIKVISION 24" MONITOR DS-D6024F2-BP2 | Hikvision 24" Monitor DS-D6024F2-BP2 |
| 1268 | PENTANIK 32 INCH VOICE CONTROL ANDROID TV | Pentanik 32 Inch Voice Control Android TV |
| 1271 | EZVIZ 64 GB SD CARD | EZVIZ 64 GB SD Card |
| 1272 | EZVIZ 128 GB SD CARD | EZVIZ 128 GB SD Card |
| 1274 | UNIVIEW IP CAMERA IPC2124LR5-DUPF40M-F | Uniview IP Camera IPC2124LR5-DUPF40M-F |
| 1279 | PC POWER P64 64GB USB 3.2 GEN1 TYPE-C DUAL FLASH DRIVE | PC Power P64 64GB USB 3.2 GEN1 Type-C Dual Flash Drive |
| 1293 | ATLAS 19" MONITOR | Atlas 19" Monitor |
| 1296 | DTECH DT-HF-2050 50M HDMI TO HDMI FIBER OPTIC CABLE | D-Tech DT-HF-2050 50M HDMI to HDMI Fiber Optic Cable |
| 1300 | SONY ECM 738 CONFERENCE MICROPHONE GOOSE NECK CONDENSER MICROPHONE | Sony Ecm 738 Conference Microphone Goose Neck Condenser Microphone |
| 1304 | DTECH 3M CABLE | D-Tech 3M Cable |
| 1306 | NEXAKEY CAT 6 CABLE (GRAY) | Nexakey Cat 6 Cable (Gray) |
| 1323 | E-LINK AC DC BOX ADAPTER | E-Link AC DC Box Adapter |
| 1324 | NEXAKEY BOX ADAPTOR | Nexakey Box Adaptor |
| 1325 | GIGASONIC 19.5 INCH MONITOR | Gigasonic 19.5 Inch Monitor |
| 1329 | UNIVIEW UAC-B114-AF40G-W 4MP HD BULLET CAMERA WITH AUDIO, FULL-COLOR, 20M IR | Uniview UAC-B114-AF40G-W 4MP HD Bullet Camera with Audio, Full-Color, 20M IR |
| 1330 | UNIVIEW UAC-B124-AF40MG-W 4MP HD BULLET CAMERA WITH AUDIO, 40M IR | Uniview UAC-B124-AF40MG-W 4MP HD Bullet Camera with Audio, 40M IR |
| 1331 | UNIVIEW UAC-D114-F28G 4MP HD DOME CAMERA, 20M IR | Uniview UAC-D114-F28G 4MP HD Dome Camera, 20M IR |
| 1332 | UNIVIEW UAC-T124-AF28MG-W 4MP HD DOME CAMERA WITH AUDIO, FULL-COLOR, 40M IR | Uniview UAC-T124-AF28MG-W 4MP HD Dome Camera with Audio, Full-Color, 40M IR |
| 1336 | IKE 32 PORT PABX MACHINE | IKE 32 Port PABX Machine |
| 1337 | INTERCOM SET TS-102 | Intercom Set TS-102 |
| 1339 | ONV RJ45 CONNECTOR | ONV RJ45 Connector |
| 1341 | E-LINK 4 PORT POE SWITCHES | E-Link 4 Port PoE Switches PoE Switch |
| 1342 | IKE 56 PORT PABX MACHINE | IKE 56 Port PABX Machine |
| 1346 | TOTEN 22U 600 X 600 X 1200 MM SERVER RACK \|\|ZIA | Toten 22U 600 X 600 X 1200 Mm Server Rack \|\|Zia |
| 1347 | REALVIEW MONITOR 21.45" | Realview Monitor 21.45" |
| 1353 | GIGA-LINK OUDTOOR WATERPROOF POE SWITCH 8*10/100MBPS POE PORT,2*10/100MBPS UP LINK PORT - 120W - 250M | Giga Link Waterproof PoE Switch 8*10/100MBPS PoE PORT,2*10/100MBPS Up Link Port - 120W - 250M |
| 1354 | GIGA LINKOUDTOOR WATERPROOF POE SWITCH 4*10/100MBPS POE PORT,2*10/100MBPS UP LINK PORT - 65W | Giga Link Waterproof PoE Switch 4*10/100MBPS PoE PORT,2*10/100MBPS Up Link Port - 65W |
| 1355 | DAHUA DH-IPC-HFW3430S-SS 4 MP WDR BULLET NETWORK CAMERA UP TO 40 M IR DISTANCE | Dahua DH-IPC-HFW3430S-SS 4 MP WDR Bullet Network Camera Up to 40 M IR Distance |
| 1356 | MIRACALL TAD-424 | Miracall TAD-424 |
| 1365 | GIGA LINK CLOUD-MANAGED POE SWITCH RR-GB1621A | Giga Link Cloud-Managed PoE Switch RR-GB1621A |
| 1367 | GIGASONIC 20.5" MONITOR | Gigasonic 20.5" Monitor |
| 1376 | E-LINK 24PORT NETWORKING POE SWITCH EL-224PS | E-Link 24-Port Networking PoE Switch EL-224PS |
| 1377 | KSTAR HP910CS 1KVA ONLINE UPS | K-Star HP910CS 1KVA Online UPS |
| 1380 | XTECH CAT-6 305M OUTDOOR (BLACK). | Xtech CAT-6 305M Outdoor (Black). |
| 1382 | PIXEL MULTIPLE CRIMPER | Pixel Multiple Crimper |
| 1384 | HIKVISION DS-K1T342EFWX VALUE SERIES FACE ACCESS TERMINAL | Hikvision DS-K1T342EFWX Value Series Face Access Terminal |
| 1385 | BDCOM S1500-24P2G2S UNMANAGED FULL- GIGABIT MULTI- SERVICE POE SWITCH | BDCOM S1500-24P2G2S Unmanaged Full- Gigabit Multi- Service PoE Switch |
| 1390 | D-LINK 1000-BWSC-20SB 20KM GIGABIT MEDIA CONVERTER 1PAIR | D-Link 1000-BWSC-20SB 20KM Gigabit Media Converter 1PAIR |
| 1398 | BRB 23/76 FT CABLE | BRB 23/76 Ft Cable |
| 1400 | GIGABYTE GAMING A16 GMH LAPTOP/ INTEL I7 PROCESSOR | Gigabyte Gaming A16 Gmh Laptop/ Intel I7 Processor |
| 1402 | GIGA LINK 8 PORT POE GIGA SWITCH WITH FULL GIGA RR-GQ82BSF | Giga Link 8 Port PoE Giga Switch with Full Giga RR-GQ82BSF |
| 1405 | DTECH 10M HDMI 4K 2.0 FIBER CABLE | D-Tech 10M HDMI 4K 2.0 Fiber Cable |
| 1406 | GIGA LINK 16 PORT POE SWITCH FULL GIGA RR-GQ1622B | Giga Link 16 Port PoE Switch Full Giga RR-GQ1622B |
| 1410 | DAHUA DH-IPC-HDW1439TL1-PV | Dahua DH-IPC-HDW1439TL1-PV IP Camera |
| 1420 | HIKVISION DS-2DE2C400MWG-E 4MP FIXED OUTDOOR SMART HYBRID-LIGHT PT IP CAMERA | Hikvision DS-2DE2C400MWG-E 4MP Fixed Outdoor Smart Hybrid-Light PT IP Camera |
| 1421 | A4 TECH USB EXTENSION CABLE | A4Tech USB Extension Cable |
| 1425 | DIGITAL X 650VA OFFLINE UPS | Digital X 650VA Offline UPS |
| 1428 | PIXEL WIRELESS MOUSE | Pixel Wireless Mouse |
| 1429 | GIGA LINK 24 PORT POE SWITCH FULL GIGA RR-GQ2421B | Giga Link 24 Port PoE Switch Full Giga RR-GQ2421B |
| 1431 | DTECH 3M USB EXTENSION CABLE | D-Tech 3M USB Extension Cable |
| 1432 | 1KV IPS WITH UPS MODE &12 VOLT 200AH HAMKO BATTERY | Hamko 1KV IPS with UPS Mode &12 Volt 200Ah Battery |
| 1433 | PENTANIK 65" SMART ANDROID 4K ULTRA TV | Pentanik 65" Smart Android 4K Ultra TV |
| 1446 | IPC2314LB-AF40-DL-A1 UNIVIEW IP CAMERA | Uniview IPC2314LB-AF40-DL-A1 IP Camera |
| 1451 | BRB POWER CABLE | BRB Power Cable |
| 1452 | BRB POWER CABLE | BRB Power Cable |
| 1453 | BRB POWER CABLE | BRB Power Cable |
| 1463 | HIKVISION IP CAMERA DS-2CD1163G2-LIU | Hikvision IP Camera DS-2CD1163G2-LIU |
| 1464 | GIGA LINK 8 PORT POE SWITCH RR-GQ81BSF 6PORT & 2 UPLINK GIGA | Giga Link 8 Port PoE Switch RR-GQ81BSF 6-Port & 2 Uplink Giga |
| 1465 | SANDISK 128 GB MEMORY CADR | SanDisk 128 GB Memory Cadr |
| 1469 | HIKVISION CAT-6 U/UTP, 305 METER, BLUE NETWORK CABLE | Hikvision CAT-6 U/UTP, 305 Meter, Blue Network Cable |
| 1472 | PENTANIK 75 INCH 4K FRAMELESS VOICE CONTROL ANDROID TV | Pentanik 75 Inch 4K Frameless Voice Control Android TV |
| 1473 | GIGA LINK 16 PORT POE SWITCH FULL GIGA | Giga Link 16 Port PoE Switch Full Giga |
| 1476 | GIGA LINK 24PORT POE SWITCH 2 PORT UP LINK GIGA RR-GB2421A | Giga Link 24-Port PoE Switch 2 Port Up Link Giga RR-GB2421A |
| 1477 | GIGA-LINK 8 PORT OUTDOOR POE RR-FS82A | Giga Link 8 Port Outdoor PoE RR-FS82A PoE Switch |
| 1481 | CUDY 8-PORT DESKTOP SWITCH | Cudy 8-Port Desktop Switch |
| 1485 | IKE 12 PORT PABX MACHINE | IKE 12 Port PABX Machine |
| 1486 | PANASONIC TS62SX DISPLAY SET | Panasonic TS62SX Display Set |
| 1495 | EZVIZ CP1 LITE 2MP PAN & TILT WIFI DOME IP CAMERA | EZVIZ CP1 Lite 2MP Pan & Tilt Wi-Fi Dome IP Camera |
| 1503 | UNV IP IPC2312LB-AF40-DL-A1 | Uniview IP IPC2312LB-AF40-DL-A1 IP Camera |
| 1504 | ADP CAT 6 CABLE ORANGE | ADP Cat 6 Cable Orange |
| 1505 | TENDA AC1200 MU-MIMO DUAL BAND GIGABIT ROUTER | Tenda AC1200 MU-MIMO Dual Band Gigabit Router |
| 1506 | SOLITINE PATCH CORD 2METER | Solitine Patch Cord 2 Meter |
| 1507 | SOLITINE FACE PLATE (D) | Solitine Face Plate (D) |
| 1508 | SOLITINE MODULAR | Solitine Modular |
| 1509 | GIGA LINK XPON SINGLE PORT ONU | Giga Link XPON Single Port ONU |
| 1510 | DTECH DT-H006 5 METER 4K HDMI CABLE | D-Tech DT-H006 5 Meter 4K HDMI Cable |
| 1514 | RAPOO WIRELESS MOUSE | Rapoo Wireless Mouse |
| 1519 | HIKVISION DS-2CD1T27G2H-LIU | Hikvision DS-2CD1T27G2H-LIU IP Camera |
| 1521 | DS-2CD1327G2H-LIU | Hikvision DS-2CD1327G2H-LIU IP Camera |
| 1523 | GEESUU CLOUDWING MONITOR,MV238L2F, 23.8INCH. FHD 100HZ, VA | Geesuu Cloudwing MONITOR,MV238L2F, 23.8INCH. FHD 100Hz, VA |
| 1525 | UNV MW-LC24-C 24-INCH 100HZ IPS PANEL LED FHD MONITOR | Uniview MW-LC24-C 24-Inch 100Hz IPS Panel LED FHD Monitor |
| 1526 | IPC3612LB-AF28-DL-A1 UNIVIEW 2MP AUDIO FULL COLOR DOME NETWORK CAMERA | Uniview IPC3612LB-AF28-DL-A1 2MP Audio Full Color Dome Network Camera |
| 1527 | GIGA LINK POE SWITCH RR-GV42M | Giga Link PoE Switch RR-GV42M |
| 1528 | MONITOR ESONIC 19 INCH | Esonic Monitor 19 Inch |
| 1529 | ALIMOTO 64 GB MICRO SD CARD | Alimoto 64 GB Micro SD Card |
| 1530 | GEESUU CLOUDWING MONITOR, 195A, 19.5 INCH, HD+, 75HZ | Geesuu Cloudwing Monitor, 195A, 19.5 Inch, HD+, 75Hz |
| 1531 | GIGA LINK 8 PORT POE SWITCH RR-GV82M | Giga Link 8 Port PoE Switch RR-GV82M |
| 1533 | GIGA LINK 8 PORT POE GIGA SWITCH GQ411A | Giga Link 8 Port PoE Giga Switch GQ411A |
| 1537 | IPC-PS70FP-6MOWED (CRUISER DUAL LENS 6MP FULL COLOR POE OUTDOOR PT CAMERA (TWO WAY TALK) ) | IPC-PS70FP-6MOWED (Cruiser Dual Lens 6MP Full Color PoE Outdoor PT Camera (Two Way Talk) ) |
| 1548 | RAPOO B20 SILENT WIRELESS MOUSE | Rapoo B20 Silent Wireless Mouse |
| 1550 | GIGA LINK GQ42A 4 PORT FULL GIGA POE SWITCH | Giga Link GQ42A 4 Port Full Giga PoE Switch |
| 1551 | SEAGATE 16GB HDD | Seagate 16GB HDD |
| 1558 | TOSHIBA 1TB LAPTOP HDD | Toshiba 1TB Laptop HDD |
| 1559 | DAHUA U106 64GB USB 3.2 PEN DRIVE | Dahua U106 64GB USB 3.2 Pen Drive |
| 1561 | VENTION KEAB0 3 IN 1 MULTI-FUNCTION CABLE CRIMPING TOOL | Vention KEAB0 3 in 1 Multi-Function Cable Crimping Tool |
| 1562 | KINGFAST F10 128GB SATA III 6GB/S SSD | KingFast F10 128GB SATA Iii 6GB/S SSD |
| 1569 | GAOXINQI HCD399-52C/ 126C CALLER ID TELEPHONE SET | Gaoxinqi HCD399-52C/ 126C Caller ID Telephone Set |
| 1582 | PANASONIC KX-T7705SX | Panasonic KX-T7705SX |
| 1584 | SAFENET CAT-7 S/FTP LSZH SOLID CABLE 23AWG | Safenet CAT-7 S/Ftp LSZH Solid Cable 23AWG |
| 1585 | SAFENET CAT6A RJ45 SHIELDED CONNECTOR | Safenet CAT6A RJ45 Shielded Connector |
| 1586 | ALIMOTO 128 GB MICRO SD CADR \|\| CL-128 | Alimoto 128 GB Micro SD Cadr \|\| CL-128 |
| 1596 | UGREEN RJ45 CONNECTOR | Ugreen RJ45 Connector |
| 1599 | DELI POWER STRIP 4PORT T703 | Deli Power Strip 4-Port T703 |
| 1603 | IDS-7108HQHI-M1/T | Hikvision IDS-7108HQHI-M1/T DVR |
| 1607 | A4TECH OP-330 USB WIRED MOUSE | A4Tech OP-330 USB Wired Mouse |
| 1608 | TURBO HD CAMERA DS-2CE76G0T-LPFS | Hikvision Turbo HD Camera DS-2CE76G0T-LPFS |
| 1618 | POWER PAC 1200 VA UPS | Power Pac 1200 VA UPS |
| 1619 | CUDY 4G ROUTER LTE N300 | Cudy 4G Router LTE N300 |
| 1622 | IKE 64 PORT PABX MACHINE | IKE 64 Port PABX Machine |
| 1625 | ATLAS 22" MONITOR | Atlas 22" Monitor |
| 1629 | E-LINK 24 PORT CLOUD MANAGED GIGABIT POE SWITCH EL-416CGP | E-Link 24 Port Cloud Managed Gigabit PoE Switch EL-416CGP |
| 1641 | TRUST PRINT TONER 85A | Trust Print Toner 85A |
| 1643 | CUDY 5-PORT DESKTOP SWITCH | Cudy 5-Port Desktop Switch |
| 1649 | PC POWER GAMING MONITOR | PC Power Gaming Monitor |
| 1651 | XTECH PERFORMANCE SMART MINI DC UPS | Xtech Performance Smart Mini DC UPS |
| 1652 | RJ45-TO-USB DETECH | D-Tech RJ45-TO-USB |
| 1654 | TENDA 8 PORT ETHERNET SWITCH | Tenda 8 Port Ethernet Switch |
| 1655 | E-LINK CLOUD MANAGED 8 PORT SWITCH EL-208CPS | E-Link Cloud Managed 8 Port Switch EL-208CPS |
| 1661 | WD | Western Digital |
| 1663 | DTECH 30 M USB EXTENSION CABLE | D-Tech 30 M USB Extension Cable |
| 1678 | MEARI S7 DUAL PLUS 2K OUTDOOR DUAL LENS SMART PTZ CAMERA | Meari S7 Dual Plus 2K Outdoor Dual Lens Smart PTZ Camera |
| 1679 | GREEN MAX 650VA UPS | Green Max 650VA UPS |
| 1684 | E-LINK EL-/7+ | E-Link EL-/7+ PoE Switch |
| 1685 | E-LINK EL-308 10 PORT GIGABIT SWITCH 120W | E-Link EL-308 10 Port Gigabit Switch 120W |

## Names that still do not say what the product is

185 published products. Their category has no type in `import.json` `nameTypes`, or a type would be a guess (accessories, sound, printers, intercoms). An owner `name` override fixes each one.

| ERP id | Name | Category |
|---:|---|---|
| 34 | D-Link UTP Cat 6 | cable-connectors |
| 57 | 100 W PA Amplifier, 4 Zone, Bluetooth (A-BT-4Z-100W) | pa-sound-system |
| 59 | Multiplug | ups-power |
| 62 | Pendrive 128 GB | hard-disk-storage |
| 64 | 64 GB Memory | computer-accessories |
| 65 | Canleen CT-770 | computer-accessories |
| 144 | HP 05A Black Original LaserJet Toner Cartridge (CE505A) | printer-toner |
| 145 | Power Supply | ups-power |
| 152 | 32 GB Memory | computer-accessories |
| 158 | HDMI 3M | cable-connectors |
| 160 | 128 GB Memory | computer-accessories |
| 164 | WGP | computer-accessories |
| 165 | CR 1220 | computer-accessories |
| 191 | HP 80A Black Original LaserJet Toner Cartridge (CF280A) | printer-toner |
| 192 | HP 85A Black Original LaserJet Toner Cartridge (CE285A) | printer-toner |
| 217 | 3 M USB Extension | computer-accessories |
| 218 | 5 M USB Extension | computer-accessories |
| 354 | Converter Cat6 to HDMI | cable-connectors |
| 404 | Ayzo Mixer Aplifier A-BT-4Z-680WATTS UAE – 1 Unit | pa-sound-system |
| 410 | 200 W PA Amplifier (A-BT-4Z) | pa-sound-system |
| 430 | Gooseneck Microphone (380-AS) | pa-sound-system |
| 509 | Power Supply Adaptor 220VAC 12VDC | ups-power |
| 523 | Allen & Heath AE8562 Touch Screen Display for GLD-112 Mixer | pa-sound-system |
| 534 | Dahua UTP Cat 6 | cable-connectors |
| 560 | Wireless with 2 Microphones | pa-sound-system |
| 566 | Processor | computer-accessories |
| 568 | RAM | computer-accessories |
| 569 | Cooling Fan | computer-accessories |
| 571 | Hikvision Micro SD 128 GB | cctv-accessories |
| 579 | HP 76A Black Original LaserJet Toner Cartridge (CF276A) | printer-toner |
| 580 | H-7115A/C-EP25 | printer-toner |
| 610 | ZKTeco EX-802 Plastic Exit Button | access-control |
| 642 | Hellotel TS-250 | intercom-telephone |
| 646 | Line Cord | intercom-telephone |
| 667 | Dintek 24-Port Patch Panel with CAT-6 Module | cable-connectors |
| 669 | 1" PVC Conduit Pipe | cctv-accessories |
| 670 | 3/4 inch PVC Pipe | cctv-accessories |
| 671 | 1.25-inch Flexible Conduit Pipe | cctv-accessories |
| 672 | 3/4 inch Flexible Pipe | cctv-accessories |
| 673 | 1 inch Plastic Channel | cctv-accessories |
| 674 | 1.5 inch Plastic Channel | cctv-accessories |
| 675 | 2 inch Plastic Channel | cctv-accessories |
| 678 | Cabling and Installation Service for 98 Nodes | other |
| 679 | Dintek Face Plate | cctv-accessories |
| 680 | Dintek CAT-6 Module | cctv-accessories |
| 689 | ZKTeco Bio Software with License | access-control |
| 694 | HDMI KVM Extender over Cat6 (120 m) | cable-connectors |
| 709 | Big Size Housing | cctv-accessories |
| 715 | 60 Amplifier | pa-sound-system |
| 733 | HDMI to VGA Converter | computer-accessories |
| 734 | VGA to HDMI Converter | computer-accessories |
| 739 | ZKTeco EX-801B Metal Exit Button | access-control |
| 765 | Headband Microphone | pa-sound-system |
| 768 | Ethernet Patch Cord 5 m | cable-connectors |
| 774 | Wired Barcode Scanner (M10) | computer-accessories |
| 775 | Rongta RP400H 4-inch Thermal Transfer Barcode Label Printer | printer-toner |
| 785 | HP 682 Black Original Ink Advantage Cartridge (3YM77AA) | printer-toner |
| 786 | HP 682 Tri-color Original Ink Advantage Cartridge (3YM76AA) | printer-toner |
| 789 | OM4 Duplex LC-LC Fibre Patch Cord, LSZH, 2.0 mm, 3 m (5422-3031VT) | cable-connectors |
| 794 | Canon CanoScan LiDE 300 A4 Flatbed Scanner | computer-accessories |
| 795 | USB Hub Port | computer-accessories |
| 800 | Fiber Optic Media Converter A&B Pair | cable-connectors |
| 801 | D-Tech USB Hub 3.0 | computer-accessories |
| 805 | Jovision 64 GB Memory | computer-accessories |
| 818 | HT-568R Dual Modular Crimping Tool (RJ45 / RJ11) | cable-connectors |
| 819 | D-Tech DT-7073 HDMI Extender 50 Meter | cable-connectors |
| 838 | D-Link Gigabit Fiber Media Converter S/a-S/B | cable-connectors |
| 839 | USB 3.0 to 2.5-inch External Enclosure | computer-accessories |
| 848 | Hellotel TS-500 Plus | pa-sound-system |
| 855 | Prospect 85A Black China Toner Cartridge | printer-toner |
| 856 | Prospect 80A Black China Toner Cartridge | printer-toner |
| 858 | Trust 26A Black China Toner Cartridge | printer-toner |
| 870 | D-Link 1 Meter CAT-6 Patch Cord | cable-connectors |
| 871 | Oraimo Headphon | cable-connectors |
| 902 | Hellotel TS-150 | intercom-telephone |
| 906 | Jovision 256 GB Memory | cctv-accessories |
| 908 | HDMI Extender 60 m with KVM (over Cat6) | computer-accessories |
| 913 | LONG-18AH-SLA-BATTARY | ups-power |
| 922 | Trust Print Toner MLT-D101L | printer-toner |
| 923 | D-Tech HDMI Spliter 4K*2K 2 Port DT-7142 | cctv-accessories |
| 929 | D-Tech DT-7054A HDMI USB KVM Extender, 100 m, with IR | computer-accessories |
| 946 | Canon imageCLASS LBP6030 Mono Laser Printer | printer-toner |
| 965 | PoE Converter | computer-accessories |
| 986 | Panasonic KX-T7786MX | intercom-telephone |
| 991 | Trust True 166A Black Laser Toner Cartridge | printer-toner |
| 995 | Bulb Dual Lanes | other |
| 996 | TX-20 Pro | computer-accessories |
| 997 | TX-10 Pro | computer-accessories |
| 1006 | Panasonic KX-TS101MX | intercom-telephone |
| 1019 | Panasonic KX-T7705MX | intercom-telephone |
| 1024 | Panasonic TCS-101 | intercom-telephone |
| 1041 | Gigabyte GA-H81M-H Intel H81 LGA1150 DDR3 Motherboard | computer-accessories |
| 1054 | 200W Mixer Amplifier (A-BT-4Z-200W) | pa-sound-system |
| 1055 | Unidirectional Handheld Dynamic Microphone (AYZ-HM-101) | pa-sound-system |
| 1056 | Capsule-Type Gooseneck Microphone (AZ-MIC-102) | pa-sound-system |
| 1057 | HP EliteBook 850 G3 15.6-inch Business Laptop | other |
| 1058 | Rongta RP336-U Thermal POS Receipt Printer (USB) | printer-toner |
| 1069 | Deli Power Strip 6 Point | ups-power |
| 1071 | VNC Jack | cctv-accessories |
| 1075 | ZKTeco 8.0 Software License for 5 Device | access-control |
| 1076 | ZKTeco 8.0 Software License for 10 Device | access-control |
| 1092 | Full PC Setup, Intel Core i5 6th Gen | computer-accessories |
| 1094 | Prospect Toner ML111S | printer-toner |
| 1095 | Samsung Printer Accessories 2070 Power Supply | printer-toner |
| 1096 | PoE Splitter | cctv-accessories |
| 1100 | HDMI Splitter 4K x 2K 1 to 2 Port | cctv-accessories |
| 1101 | Rongta RP400H 4-inch Thermal Transfer Barcode Label Printer | printer-toner |
| 1102 | Barcode Label Printer Ribbon | printer-toner |
| 1103 | Sticker Paper Roll 1 inch to 1.5 inch | printer-toner |
| 1136 | HDMI Splitter 4K*2K 1*4 Port | cctv-accessories |
| 1147 | D-Tech HDMI Cabel 30M | cable-connectors |
| 1158 | Power Strip Speed MTS-B545 3M 2PIN Round 4-Port | ups-power |
| 1160 | Power Strip Speed MTS-K145 3M 2ROUND Pin 4-Port | ups-power |
| 1181 | Male Female Extension | cctv-accessories |
| 1182 | VGA to HDMI Converter | cable-connectors |
| 1184 | Panasonic Display Set TS-500SP | intercom-telephone |
| 1188 | 298 Crimper | cctv-accessories |
| 1206 | Nexakey NX-A86H Exit Button | access-control |
| 1215 | Logitech GROUP Video Conferencing System | computer-accessories |
| 1219 | Adata DDR-3 4 GB RAM | computer-accessories |
| 1221 | Nexakey K2RR No-Touch Exit Button with Remote | access-control |
| 1224 | Adata DDR-3 8GB RAM | computer-accessories |
| 1234 | Logitech BCC950 ConferenceCam Full HD Webcam and Speakerphone | computer-accessories |
| 1236 | HTDZ HT-3388R UHF Wireless Conference System Receiver (Main Unit) | pa-sound-system |
| 1237 | HTDZ HT-3388C UHF Wireless Conference Chairman Microphone Unit | pa-sound-system |
| 1238 | HTDZ HT-3388D UHF Wireless Conference Delegate Microphone Unit | pa-sound-system |
| 1258 | Canon Printer Accessories CANON/HP-6030 Printer Delivery Unit | printer-toner |
| 1273 | HDMI 60M Extender | cable-connectors |
| 1278 | A4Tech PK-910H 1080p Full HD Webcam | computer-accessories |
| 1284 | Display, No Brand, 15.6 inch LED 40-Pin (Old) | computer-accessories |
| 1297 | Modular Crimping Tool W-319 | cable-connectors |
| 1298 | Ahuja SSB-120 120W PA Mixer Amplifier | pa-sound-system |
| 1300 | Sony Ecm 738 Conference Microphone Goose Neck Condenser Microphone | pa-sound-system |
| 1308 | Panasonic KX-TDA100D Hybrid IP-PBX System (96-Line Configuration) | intercom-telephone |
| 1309 | Panasonic KX-TDA100D Hybrid IP-PBX System (72-Line Configuration) | intercom-telephone |
| 1310 | Panasonic KX-TDA100D Hybrid IP-PBX System (48-Line Configuration) | intercom-telephone |
| 1311 | Panasonic KX-NS300 Smart Hybrid PBX (32-Line Configuration) | intercom-telephone |
| 1340 | Cudy M1200 AC1200 Dual-Band Mesh Wi-Fi System (3-Pack) | router-wifi |
| 1356 | Miracall TAD-424 | intercom-telephone |
| 1366 | 2.4 GHz Long-Range Outdoor Wireless Bridge CPE | router-wifi |
| 1380 | Xtech CAT-6 305M Outdoor (Black). | cable-connectors |
| 1382 | Pixel Multiple Crimper | cctv-accessories |
| 1386 | HTB-3100A/B Fibre Media Converter Pair, 25 km | network-switch |
| 1390 | D-Link 1000-BWSC-20SB 20KM Gigabit Media Converter 1PAIR | cctv-accessories |
| 1400 | Gigabyte Gaming A16 Gmh Laptop/ Intel I7 Processor | laptop-desktop |
| 1408 | RJ45 LAN Joiner | cable-connectors |
| 1412 | Dahua DHI-ASI3204E-DW Face Recognition Access Controller (Wi-Fi) | access-control |
| 1414 | Dahua ASI6214S-D Face Recognition Access Controller (4.3", IP65) | access-control |
| 1426 | Software and Centralization | other |
| 1445 | 650 VA Voltage Stabilizer | ups-power |
| 1450 | 1 1/2 inch Hose Pipe | cctv-accessories |
| 1454 | 1 inch Hose Pipe | cctv-accessories |
| 1455 | 1/2 inch PVC Elbow | cctv-accessories |
| 1456 | 1/2 inch PVC Socket | cctv-accessories |
| 1457 | 1/2 inch PVC Pipe | cctv-accessories |
| 1458 | 3/4 inch PVC Pipe | cctv-accessories |
| 1459 | 3/4 inch PVC Elbow | cctv-accessories |
| 1460 | 3/4 inch PVC Tee | cctv-accessories |
| 1461 | 3/4 inch PVC Socket | cctv-accessories |
| 1462 | 3/4 inch Hose Pipe | cctv-accessories |
| 1465 | SanDisk 128 GB Memory Cadr | cctv-accessories |
| 1486 | Panasonic TS62SX Display Set | intercom-telephone |
| 1490 | TR-WE45-A-IN | cctv-accessories |
| 1506 | Solitine Patch Cord 2 Meter | cable-connectors |
| 1507 | Solitine Face Plate (D) | intercom-telephone |
| 1508 | Solitine Modular | intercom-telephone |
| 1532 | HDMI Video Capture 4K 30Hz | cctv-accessories |
| 1555 | Tripod 5 Feet | cctv-accessories |
| 1563 | Star Screwdriver | cctv-accessories |
| 1564 | Cutting Pliers | cctv-accessories |
| 1565 | Nose Pliers | cctv-accessories |
| 1582 | Panasonic KX-T7705SX | intercom-telephone |
| 1583 | EZVIZ DP2C Wire-free Peephole Video Doorbell | intercom-telephone |
| 1586 | Alimoto 128 GB Micro SD Cadr \|\| CL-128 | computer-accessories |
| 1588 | HT-210C RJ45 Crimping Tool | cctv-accessories |
| 1589 | Crimping Tool N568R | cable-connectors |
| 1590 | Crimping Tool TC-CT68 | cable-connectors |
| 1599 | Deli Power Strip 4-Port T703 | ups-power |
| 1620 | ZKTeco CMP200 Automatic Parking Barrier Gate (4.5 m boom) | access-control |
| 1621 | ZKTeco VR30 79GHz Radar Vehicle Detector for Barriers | access-control |
| 1641 | Trust Print Toner 85A | printer-toner |
| 1652 | D-Tech RJ45-TO-USB | computer-accessories |
| 1661 | Western Digital | hard-disk-storage |
| 1665 | HDMI KVM Extender (200KVM) | cable-connectors |
| 1668 | Metal Exit Button (TM04.METAL) | access-control |

## Follow-up: names fixed in the second pass (8 Dec 2026)

**How this was checked.** The ERP database is not reachable from a clean checkout, so the 185-name list above was **not regenerated**; it is taken as is from the 7 Dec run. What was re-checked: every override id exists in the ERP export (`data/tmebd/products_raw.tsv`), and `loadOverrides` applies all 31 new `name` rows against it (no unknown id, no field given twice). The wording comes only from the ERP name, the ERP category, `catalogue_researched.json` and `data/tmebd/enriched/`. Where those do not say what a product is, the product is in the "needs owner" table, not guessed. Re-run the loader against the ERP before the production import and compare this list.

Of the 185: 31 get an owner row, 4 are fixed by the typo rule (871, 923, 1147, 1465), 27 need the owner, and the other 123 already say what the product is (toner and ink cartridges, printers, crimping tools, pipes, exit buttons, PBX systems and so on): the list above flagged them because their category has no type in `nameTypes`. They need no row.

### ERP typos: one general rule

`displayName` now fixes these whole-word typos (unit-tested; model codes that merely contain the letters are left alone): Aplifier, Cabel, Cadr, Headphon, Inchi, Oudtoor, Spliter. It also corrects names outside the 185 (for example "24 Inchi" monitors). Names set by an owner row are not touched by it.

| ERP id | Before | After |
|---:|---|---|
| 871 | Oraimo Headphon | Oraimo Headphone |
| 923 | D-Tech HDMI Spliter 4K*2K 2 Port DT-7142 | D-Tech HDMI Splitter 4K*2K 2 Port DT-7142 |
| 1147 | D-Tech HDMI Cabel 30M | D-Tech HDMI Cable 30M |
| 1465 | SanDisk 128 GB Memory Cadr | SanDisk 128 GB Memory Card |
| 876 | Uniview 24 Inchi Monitor | Uniview 24 Inch Monitor |
| 1037 | Pentanik 24 Inchi Smart Android Monitor | Pentanik 24 Inch Smart Android Monitor |
| 1050 | Pentanik 24 Inchi Basic TV 24DN18 | Pentanik 24 Inch Basic TV 24DN18 |

### Owner `name` rows added to `clients/tmebd/import/overrides.csv` (31)

| ERP id | Before | After |
|---:|---|---|
| 34 | D-Link UTP Cat 6 | D-Link UTP Cat 6 Cable |
| 534 | Dahua UTP Cat 6 | Dahua UTP Cat 6 Cable |
| 158 | HDMI 3M | HDMI Cable 3 M |
| 165 | CR 1220 | CR1220 Battery |
| 404 | Ayzo Mixer Aplifier A-BT-4Z-680WATTS UAE – 1 Unit | Ayzo A-BT-4Z-680W Mixer Amplifier |
| 560 | Wireless with 2 Microphones | Wireless Microphone Set with 2 Microphones |
| 571 | Hikvision Micro SD 128 GB | Hikvision Micro SD Card 128 GB |
| 580 | H-7115A/C-EP25 | H-7115A/C-EP25 Toner Cartridge |
| 646 | Line Cord | Telephone Line Cord |
| 913 | LONG-18AH-SLA-BATTARY | Long 18Ah SLA Battery |
| 922 | Trust Print Toner MLT-D101L | Trust Print MLT-D101L Toner Cartridge |
| 991 | Trust True 166A Black Laser Toner Cartridge | True Trust 166A Black Laser Toner Cartridge |
| 1094 | Prospect Toner ML111S | Prospect ML111S Toner Cartridge |
| 1641 | Trust Print Toner 85A | Trust Print 85A Toner Cartridge |
| 1095 | Samsung Printer Accessories 2070 Power Supply | Power Supply for Samsung 2070 Printer |
| 1258 | Canon Printer Accessories CANON/HP-6030 Printer Delivery Unit | Printer Delivery Unit for Canon/HP 6030 |
| 1284 | Display, No Brand, 15.6 inch LED 40-Pin (Old) | Laptop Display 15.6 inch LED 40-Pin (Old) |
| 1300 | Sony Ecm 738 Conference Microphone Goose Neck Condenser Microphone | Sony ECM 738 Conference Gooseneck Condenser Microphone |
| 1380 | Xtech CAT-6 305M Outdoor (Black). | Xtech CAT-6 Outdoor Cable 305 M (Black) |
| 1400 | Gigabyte Gaming A16 Gmh Laptop/ Intel I7 Processor | Gigabyte Gaming A16 GMH Laptop, Intel i7 |
| 1586 | Alimoto 128 GB Micro SD Cadr \|\| CL-128 | Alimoto CL-128 128 GB Micro SD Card |
| 838 | D-Link Gigabit Fiber Media Converter S/a-S/B | D-Link Gigabit Fiber Media Converter S/A-S/B |
| 1390 | D-Link 1000-BWSC-20SB 20KM Gigabit Media Converter 1PAIR | D-Link 1000-BWSC-20SB 20 km Gigabit Media Converter, 1 Pair |
| 1158 | Power Strip Speed MTS-B545 3M 2PIN Round 4-Port | Speed MTS-B545 Power Strip, 3 M, 2-Pin Round, 4-Port |
| 1160 | Power Strip Speed MTS-K145 3M 2ROUND Pin 4-Port | Speed MTS-K145 Power Strip, 3 M, 2 Round Pin, 4-Port |
| 1069 | Deli Power Strip 6 Point | Deli 6-Point Power Strip |
| 1599 | Deli Power Strip 4-Port T703 | Deli T703 4-Port Power Strip |
| 986 | Panasonic KX-T7786MX | Panasonic KX-T7786MX Telephone |
| 1006 | Panasonic KX-TS101MX | Panasonic KX-TS101MX Telephone |
| 1019 | Panasonic KX-T7705MX | Panasonic KX-T7705MX Telephone |
| 1582 | Panasonic KX-T7705SX | Panasonic KX-T7705SX Telephone |

Notes for the reviewer: 986 research says the model code itself may be mistyped; the name keeps the corrected code already in overrides.csv. 991: "True Trust" is the ERP spelling; the brand rule had read it as "Trust" plus "True".

### Needs owner (27): the repo data does not say what the product is

Nothing below is guessed. Each needs the box, the supplier or the shop to say what it is; then add a `name` row.

| ERP id | Name now | Why it cannot be named |
|---:|---|---|
| 64 | 64 GB Memory | RAM or a memory card? ERP name does not say |
| 152 | 32 GB Memory | same |
| 160 | 128 GB Memory | same |
| 805 | Jovision 64 GB Memory | memory card assumed by research ("assumed microSD"), not stated |
| 906 | Jovision 256 GB Memory | same |
| 65 | Canleen CT-770 | research assumes a headphone; no source (a differently branded CT-770 exists) |
| 164 | WGP | ERP name is only the brand; research guesses a mini UPS |
| 996 | TX-20 Pro | no maker data; research only infers "Android TV box" (low confidence) |
| 997 | TX-10 Pro | same |
| 1490 | TR-WE45-A-IN | a code only; research could not identify it |
| 995 | Bulb Dual Lanes | not clear what this is (category: other) |
| 1426 | Software and Centralization | not clear which product or licence |
| 709 | Big Size Housing | housing for a camera or a recorder? |
| 715 | 60 Amplifier | 60 what (watts assumed)? |
| 1071 | VNC Jack | possibly a BNC jack typo; not stated anywhere |
| 1181 | Male Female Extension | extension of what (power, HDMI, BNC)? |
| 1508 | Solitine Modular | modular jack type (RJ45 or RJ11) not stated |
| 1652 | D-Tech RJ45-TO-USB | adapter or cable not stated |
| 1661 | Western Digital | ERP name is just "WD"; type and size unknown |
| 642 | Hellotel TS-250 | research assumes a telephone set; no source |
| 902 | Hellotel TS-150 | same |
| 848 | Hellotel TS-500 Plus | same, and the ERP category is PA & sound |
| 1356 | Miracall TAD-424 | research says PABX only from the category and model number |
| 1024 | Panasonic TCS-101 | not a known Panasonic code; brand may be wrong |
| 1184 | Panasonic Display Set TS-500SP | TS-500 is a Hellotel range per research; brand may be wrong |
| 1486 | Panasonic TS62SX Display Set | no source; what the set is is not stated |
| 1507 | Solitine Face Plate (D) | type is clear; "(D)" (dual?) is not. Name left as is |

Also seen, not names: 871 (headphone) and 1507/1508 (face plate, modular) are filed under cable-connectors or intercom-telephone; 848 is filed under PA & sound. Their category may need a `category` override (not changed here).
