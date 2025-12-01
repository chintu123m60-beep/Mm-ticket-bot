/**
 * MM-style Ticket Bot (prefix commands)
 * Single file starter implementation (discord.js v14)
 */

const fs = require("fs");
const path = require("path");
const express = require("express");
const cron = require("node-cron");
const http = require("http");
const { Client, GatewayIntentBits, Partials,
  ActionRowBuilder, ButtonBuilder, ButtonStyle,
  PermissionsBitField, EmbedBuilder, AttachmentBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle } = require("discord.js");

// Health check server for 24/7 uptime
const app = express();
app.get("/", (req, res) => res.send("Bot is alive"));
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`Health check server running on port ${PORT}`));

// Self-pinging to keep bot alive (ULTRA aggressive)
function keepAlive() {
  http.get(`http://localhost:${PORT}/`, (res) => {
    console.log(`[KEEP-ALIVE] ✅ ${new Date().toISOString()}`);
  }).on("error", (e) => {
    console.error("[KEEP-ALIVE] ❌", e.message);
    process.exit(1);
  });
}

// Ping every 60 seconds + immediately
keepAlive();
cron.schedule("* * * * *", keepAlive);

// Discord connection monitor - VERY aggressive
let lastHealthyTime = Date.now();
let reconnectAttempts = 0;

setInterval(async () => {
  try {
    if (!client.isReady()) {
      console.log("[HEALTH] ⚠️ Not ready! Reconnecting...");
      lastHealthyTime = 0;
      reconnectAttempts++;
      
      if (reconnectAttempts > 5) {
        console.log("[HEALTH] 🔥 Too many failures, restarting...");
        process.exit(1);
      }
      
      try {
        await client.destroy();
      } catch (e) {}
      
      setTimeout(() => {
        client.login(CONFIG.TOKEN).catch(e => console.error("[LOGIN RETRY]", e.message));
      }, 1000);
    } else {
      lastHealthyTime = Date.now();
      reconnectAttempts = 0;
      console.log(`[HEALTH] ✅ OK @ ${new Date().toISOString()}`);
    }
  } catch (err) {
    console.error("[HEALTH LOOP ERROR]", err.message);
  }
}, 10000); // Check every 10 seconds

// Force exit if stalled for too long
setInterval(() => {
  const timeSinceHealthy = Date.now() - lastHealthyTime;
  if (timeSinceHealthy > 300000) { // 5 minutes
    console.log("[TIMEOUT] Bot stalled for too long! Force restart!");
    process.exit(1);
  }
}, 60000);

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers
  ],
  partials: [Partials.Channel]
});

/* ====== CONFIG ====== */
const CONFIG = {
  TOKEN: process.env.DISCORD_BOT_TOKEN,
  PREFIX: "$",
  STAFF_ROLE_ID: "1416695862951809044",
  HELPER_ROLE_ID: "1416695862951809044",
  LOG_CHANNEL_ID: process.env.LOG_CHANNEL_ID || null,
  TICKET_CATEGORY_ID: "1416695916601147433",
  TRANSCRIPT_CHANNEL_ID: "1424341608752480356",
  TICKET_CHANNEL_NAME_PREFIX: "mm-",
  DATA_DIR: "./data"
};
/* ===================================== */

if (!fs.existsSync(CONFIG.DATA_DIR)) fs.mkdirSync(CONFIG.DATA_DIR);

const PROFIT_DB = path.join(CONFIG.DATA_DIR, "profits.json");
const TICKET_DB = path.join(CONFIG.DATA_DIR, "tickets.json");
const WHITELIST_DB = path.join(CONFIG.DATA_DIR, "whitelist.json");

function readJSON(filePath) {
  try { return JSON.parse(fs.readFileSync(filePath, "utf8") || "{}"); }
  catch { return {}; }
}
function writeJSON(filePath, obj) {
  fs.writeFileSync(filePath, JSON.stringify(obj, null, 2), "utf8");
}
if (!fs.existsSync(PROFIT_DB)) writeJSON(PROFIT_DB, {});
if (!fs.existsSync(TICKET_DB)) writeJSON(TICKET_DB, {});
if (!fs.existsSync(WHITELIST_DB)) writeJSON(WHITELIST_DB, {});

function isStaff(member) {
  if (!member) return false;
  return member.roles.cache.has(CONFIG.STAFF_ROLE_ID) || member.permissions.has(PermissionsBitField.Flags.Administrator);
}
function isHelper(member) {
  if (!member) return false;
  return member.roles.cache.has(CONFIG.HELPER_ROLE_ID) || isStaff(member);
}
function mentionToId(mention) {
  if (!mention) return null;
  const m = mention.match(/^<@!?(\d+)>$/);
  return m ? m[1] : null;
}
function isValidSnowflake(id) {
  return id && /^\d{17,19}$/.test(id);
}

function getAttachment(filename) {
  const filePath = path.join(__dirname, "attached_assets", filename);
  if (fs.existsSync(filePath)) {
    return new AttachmentBuilder(filePath, { name: filename });
  }
  return null;
}

/* ---------- BUTTON HANDLERS ---------- */
client.on("interactionCreate", async (interaction) => {
  if (!interaction.isButton()) return;

  // Create ticket (from $panel)
  if (interaction.customId === "mm_create_ticket") {
    const modal = new ModalBuilder()
      .setCustomId("request_middleman_form")
      .setTitle("Request Middleman");

    const tradeInput = new TextInputBuilder()
      .setCustomId("form_trade")
      .setLabel("What is the trade?")
      .setStyle(TextInputStyle.Paragraph)
      .setPlaceholder("Describe what you are trading")
      .setRequired(true);

    const otherUserInput = new TextInputBuilder()
      .setCustomId("form_other_user")
      .setLabel("Other user ID or @mention")
      .setStyle(TextInputStyle.Short)
      .setPlaceholder("Enter user ID or mention")
      .setRequired(true);

    const psInput = new TextInputBuilder()
      .setCustomId("form_can_join_ps")
      .setLabel("Can you join private servers using links?")
      .setStyle(TextInputStyle.Short)
      .setPlaceholder("Yes / No")
      .setRequired(true);

    modal.addComponents(
      new ActionRowBuilder().addComponents(tradeInput),
      new ActionRowBuilder().addComponents(otherUserInput),
      new ActionRowBuilder().addComponents(psInput)
    );

    await interaction.showModal(modal);
    return;
  }

  // Hit Accept/Reject buttons
  if (interaction.customId === "hit_accept") {
    await interaction.reply({ content: `<@${interaction.user.id}> has **accepted** to join the team! ✅`, ephemeral: false });
    return;
  }
  if (interaction.customId === "hit_reject") {
    await interaction.reply({ content: `<@${interaction.user.id}> has **rejected** the offer. ❌`, ephemeral: false });
    return;
  }

  // Fee selection (Buyer, Seller, Split Fee)
  if (interaction.customId === "fee_buyer" || interaction.customId === "fee_seller" || interaction.customId === "fee_split") {
    const who = interaction.user;
    const feeTypeMap = { "fee_buyer": "Buyer", "fee_seller": "Seller", "fee_split": "Split Fee" };
    const chosen = feeTypeMap[interaction.customId];
    await interaction.reply({ content: `<@${who.id}> selected fee: **${chosen}**` });
    return;
  }

  // Claim
  if (interaction.customId === "mm_claim") {
    const tickets = readJSON(TICKET_DB);
    const t = tickets[interaction.channelId];
    if (!t) return interaction.reply({ content: "This is not a tracked ticket.", ephemeral: true });

    const member = interaction.guild.members.cache.get(interaction.user.id) || await interaction.guild.members.fetch(interaction.user.id).catch(()=>null);
    if (!isHelper(member)) return interaction.reply({ content: "You don't have permission to claim.", ephemeral: true });

    t.claimedBy = interaction.user.id;
    writeJSON(TICKET_DB, tickets);
    return interaction.reply({ content: `Ticket claimed by <@${interaction.user.id}>` });
  }

  // Unclaim
  if (interaction.customId === "mm_unclaim") {
    const tickets = readJSON(TICKET_DB);
    const t = tickets[interaction.channelId];
    if (!t) return interaction.reply({ content: "This is not a tracked ticket.", ephemeral: true });
    const member = interaction.guild.members.cache.get(interaction.user.id) || await interaction.guild.members.fetch(interaction.user.id).catch(()=>null);
    if (!isHelper(member)) return interaction.reply({ content: "You don't have permission to unclaim.", ephemeral: true });

    t.claimedBy = null;
    writeJSON(TICKET_DB, tickets);
    return interaction.reply({ content: `Ticket unclaimed.` });
  }

  // Close
  if (interaction.customId === "mm_close") {
    const tickets = readJSON(TICKET_DB);
    const t = tickets[interaction.channelId];
    if (!t) return interaction.reply({ content: "This channel is not tracked as a ticket.", ephemeral: true });

    try {
      await interaction.deferReply({ ephemeral: true });

      // Fetch transcript channel
      const transcriptChannel = await interaction.guild.channels.fetch(CONFIG.TRANSCRIPT_CHANNEL_ID).catch(()=>null);
      
      if (transcriptChannel) {
        // Fetch all messages from the ticket
        const messages = await interaction.channel.messages.fetch({ limit: 100 }).catch(()=>[]);
        const sortedMessages = Array.from(messages.values()).reverse();
        
        // Create transcript embed
        const transcriptEmbed = new EmbedBuilder()
          .setColor(0x5865F2)
          .setTitle("Ticket Transcript")
          .setDescription(`Ticket: <#${interaction.channelId}>\nOwner: <@${t.owner}>\nClaimed by: ${t.claimedBy ? `<@${t.claimedBy}>` : "Not claimed"}`)
          .addFields(
            { name: "Trade Details", value: t.trade || "N/A", inline: false },
            { name: "Other User", value: t.otherUser || "N/A", inline: false },
            { name: "Can Join PS Links", value: t.canJoinPS || "N/A", inline: false },
            { name: "Message Count", value: sortedMessages.length.toString(), inline: true },
            { name: "Created", value: `<t:${Math.floor(t.createdAt / 1000)}:R>`, inline: true }
          )
          .setTimestamp();

        // Add message preview
        const messagePreview = sortedMessages.slice(0, 10).map(m => `**${m.author.username}**: ${m.content.slice(0, 100)}`).join("\n") || "No messages";
        transcriptEmbed.addField("Recent Messages", messagePreview, false);

        await transcriptChannel.send({ embeds: [transcriptEmbed] });
      }

      delete tickets[interaction.channelId];
      writeJSON(TICKET_DB, tickets);

      await interaction.editReply({ content: `Ticket closed and transcript saved.` });
      await interaction.channel.delete().catch(()=>null);
    } catch (err) {
      console.error("Close ticket error:", err);
      await interaction.editReply({ content: "Error closing ticket: " + err.message });
    }
    return;
  }

  // Confirm button
  if (interaction.customId === "mm_confirm") {
    await interaction.reply({ content: `<@${interaction.user.id}> confirmed the trade. ✅` });
    return;
  }

  // Fill Form button - show modal
  if (interaction.customId === "fill_form") {
    const modal = new ModalBuilder()
      .setCustomId("trade_form_modal")
      .setTitle("Trade Information Form");

    const robloxInput = new TextInputBuilder()
      .setCustomId("roblox_user")
      .setLabel("What is your Roblox username?")
      .setStyle(TextInputStyle.Short)
      .setPlaceholder("Enter your Roblox username")
      .setRequired(true);

    const tradeInput = new TextInputBuilder()
      .setCustomId("trade_side")
      .setLabel("What is your side of the trade?")
      .setStyle(TextInputStyle.Paragraph)
      .setPlaceholder("Describe what you are trading")
      .setRequired(true);

    const psInput = new TextInputBuilder()
      .setCustomId("ps_links")
      .setLabel("Can you join private server (PS) links?")
      .setStyle(TextInputStyle.Short)
      .setPlaceholder("Yes / No")
      .setRequired(true);

    modal.addComponents(
      new ActionRowBuilder().addComponents(robloxInput),
      new ActionRowBuilder().addComponents(tradeInput),
      new ActionRowBuilder().addComponents(psInput)
    );

    await interaction.showModal(modal);
    return;
  }

  // Understanding Check - Yes button
  if (interaction.customId === "mm_understand_yes") {
    const responseEmbed = new EmbedBuilder()
      .setColor(0x57F287)
      .setTitle("MM Understanding")
      .setDescription(`<@${interaction.user.id}> understands.`);
    await interaction.reply({ embeds: [responseEmbed] });
    return;
  }

  // Understanding Check - No button
  if (interaction.customId === "mm_understand_no") {
    const responseEmbed = new EmbedBuilder()
      .setColor(0xED4245)
      .setTitle("MM Understanding")
      .setDescription(`<@${interaction.user.id}> is still confused.`);
    await interaction.reply({ embeds: [responseEmbed] });
    return;
  }
});

// Modal submit handler
client.on("interactionCreate", async (interaction) => {
  if (!interaction.isModalSubmit()) return;

  if (interaction.customId === "request_middleman_form") {
    try {
      await interaction.deferReply({ ephemeral: true });

      const trade = interaction.fields.getTextInputValue("form_trade");
      const otherUser = interaction.fields.getTextInputValue("form_other_user");
      const canJoinPS = interaction.fields.getTextInputValue("form_can_join_ps");

      // Create ticket channel
      const tickets = readJSON(TICKET_DB);
      const cleanName = `${CONFIG.TICKET_CHANNEL_NAME_PREFIX}${interaction.user.username.toLowerCase().replace(/[^a-z0-9\-]/g, "")}${interaction.user.discriminator}`;
      const permissionOverwrites = [
        { id: interaction.guild.id, deny: [PermissionsBitField.Flags.ViewChannel] },
        { id: interaction.user.id, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.AttachFiles] },
      ];
      if (isValidSnowflake(CONFIG.STAFF_ROLE_ID)) {
        permissionOverwrites.push({ id: CONFIG.STAFF_ROLE_ID, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages] });
      }

      const channel = await interaction.guild.channels.create({
        name: cleanName.slice(0, 90),
        type: 0,
        parent: CONFIG.TICKET_CATEGORY_ID || undefined,
        permissionOverwrites
      });

      tickets[channel.id] = {
        owner: interaction.user.id,
        claimedBy: null,
        createdAt: Date.now(),
        trade: trade,
        otherUser: otherUser,
        canJoinPS: canJoinPS
      };
      writeJSON(TICKET_DB, tickets);

      // Ping staff role and user
      await channel.send({ content: `<@&${CONFIG.STAFF_ROLE_ID}> <@${interaction.user.id}>` });

      // Send Middleman Request embed with form data
      const requestEmbed = new EmbedBuilder()
        .setColor(0x5865F2)
        .setTitle("Middleman Request")
        .addFields(
          { name: "Requester", value: `<@${interaction.user.id}>`, inline: false },
          { name: "Other User", value: otherUser, inline: false },
          { name: "Trade Details", value: trade, inline: false },
          { name: "Can Join PS Links", value: canJoinPS, inline: false }
        )
        .setFooter({ text: "A Middleman will assist you shortly." })
        .setTimestamp();

      const banner = getAttachment("mm_banner.webp");
      if (banner) {
        requestEmbed.setImage("attachment://mm_banner.webp");
        await channel.send({ embeds: [requestEmbed], files: [banner] });
      } else {
        await channel.send({ embeds: [requestEmbed] });
      }

      // Send Ticket Controls embed with buttons
      const controlsEmbed = new EmbedBuilder()
        .setColor(0x2F3136)
        .setTitle("Ticket Controls")
        .setDescription("Use the buttons below to **Claim** or **Close** this ticket.");

      const controlsRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("mm_claim").setLabel("✅ Claim").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId("mm_close").setLabel("❌ Close").setStyle(ButtonStyle.Danger)
      );

      await channel.send({ embeds: [controlsEmbed], components: [controlsRow] });

      await interaction.editReply({ content: `Ticket created: ${channel}` });
    } catch (err) {
      console.error("Form submit error:", err);
      await interaction.editReply({ content: "Error creating ticket: " + err.message });
    }
    return;
  }

  if (interaction.customId === "trade_form_modal") {
    try {
      const robloxUser = interaction.fields.getTextInputValue("roblox_user");
      const tradeSide = interaction.fields.getTextInputValue("trade_side");
      const psLinks = interaction.fields.getTextInputValue("ps_links");

      const responseEmbed = new EmbedBuilder()
        .setColor(0x57F287)
        .setTitle("Trade Information Submitted")
        .setDescription(`<@${interaction.user.id}> has filled out the form.`)
        .addFields(
          { name: "Roblox Username", value: robloxUser, inline: false },
          { name: "Side of Trade", value: tradeSide, inline: false },
          { name: "Can Join PS Links?", value: psLinks, inline: false }
        )
        .setTimestamp();

      await interaction.reply({ embeds: [responseEmbed] });
    } catch (err) {
      console.error("Questions form error:", err);
      await interaction.reply({ content: "Error submitting form", ephemeral: true });
    }
    return;
  }
});

/* ---------- MESSAGE COMMAND HANDLER ---------- */
client.on("messageCreate", async (message) => {
  if (message.author.bot) return;
  if (!message.content.startsWith(CONFIG.PREFIX)) return;

  const args = message.content.slice(CONFIG.PREFIX.length).trim().split(/\s+/);
  const cmd = args.shift().toLowerCase();

  const profits = readJSON(PROFIT_DB);
  const tickets = readJSON(TICKET_DB);
  const member = message.member;

  /* --------- $panel --------- */
  if (cmd === "panel") {
    if (!isStaff(member)) return message.reply("You don't have permission to post panels.");
    
    try {
      const embed = new EmbedBuilder()
        .setColor(0x5865F2)
        .setTitle("Welcome to Our MM Service")
        .setDescription(
          "If you are in need of an MM, please read our **#tos** first and then tap the **Request Middleman** button and fill out the form below.\n\n" +
          "• You will be required to vouch your middleman after the trade in the **#vouches** channel. Failing to do so within 24 hours will result in a **Blacklist** from our MM Service.\n\n" +
          "• Creating any form of troll tickets will also result in a **Middleman ban**.\n\n" +
          "+ We are **NOT** responsible for anything that happens after the trade is done."
        )
        .setFooter({ text: "Done reading? Check out #vouches" });

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("mm_create_ticket").setLabel("Request Middleman").setStyle(ButtonStyle.Primary)
      );

      const banner = getAttachment("mm_banner.webp");
      if (banner) {
        embed.setImage("attachment://mm_banner.webp");
        await message.channel.send({ embeds: [embed], files: [banner], components: [row] });
      } else {
        await message.channel.send({ embeds: [embed], components: [row] });
      }
    } catch (err) {
      console.error("Panel error:", err);
      await message.reply("Error creating panel: " + err.message);
    }
    return;
  }

  /* --------- $howto --------- */
  if (cmd === "howto") {
    if (!isStaff(member)) return message.reply("You don't have permission.");
    
    const embed = new EmbedBuilder()
      .setColor(0x5865F2)
      .setTitle("How To Get Items")
      .setDescription(
        "Want to know how to get items?\n\n" +
        "1) You find people in various trading servers\n" +
        "2) You get people to use **our middleman service**\n" +
        "3) We will help you to **secure** the item\n" +
        "4) Once **successfully receiving** the item\n" +
        "5) You, as well as the MM, will split the item(s). Our splits are **50/50** or MM can give you **100%** if they choose to."
      );

    const banner = getAttachment("mm_banner.webp");
    if (banner) {
      embed.setImage("attachment://mm_banner.webp");
      await message.channel.send({ embeds: [embed], files: [banner] });
    } else {
      await message.channel.send({ embeds: [embed] });
    }
    return;
  }

  /* --------- $questions --------- */
  if (cmd === "questions") {
    if (!isStaff(member)) return message.reply("You don't have permission.");
    
    const embed = new EmbedBuilder()
      .setColor(0x5865F2)
      .setTitle("Trade Questions")
      .setDescription(
        "Please fill out the form below to provide your trade information.\n\n" +
        "**1.** What is your Roblox user?\n" +
        "**2.** What is your side of the trade?\n" +
        "**3.** Can you join private server (PS) links?"
      );

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("fill_form").setLabel("Fill Form").setStyle(ButtonStyle.Primary)
    );

    const banner = getAttachment("mm_banner.webp");
    if (banner) {
      embed.setImage("attachment://mm_banner.webp");
      await message.channel.send({ embeds: [embed], files: [banner], components: [row] });
    } else {
      await message.channel.send({ embeds: [embed], components: [row] });
    }
    return;
  }

  /* --------- $hit --------- */
  if (cmd === "hit") {
    if (!isStaff(member)) return message.reply("You don't have permission.");
    
    const embed = new EmbedBuilder()
      .setColor(0xED4245)
      .setTitle("Join our team to make back what you lost!")
      .setDescription(
        "We regret to inform you that you have been **tricked**, and we sincerely apologize for this unfortunate situation.\n" +
        "**However**, there is a way for you to **recover**.\n\n" +
        "Are you interested in **joining** using our services to **trick** with middleman and make **profit** (50% Per Play)?\n" +
        "Please respond with `Accept` or `Reject` to indicate your decision."
      );

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("hit_accept").setLabel("✅ Accept").setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId("hit_reject").setLabel("❌ Reject").setStyle(ButtonStyle.Danger)
    );

    const banner = getAttachment("hit_banner.png");
    if (banner) {
      embed.setImage("attachment://hit_banner.png");
      await message.channel.send({ embeds: [embed], files: [banner], components: [row] });
    } else {
      await message.channel.send({ embeds: [embed], components: [row] });
    }
    return;
  }

  /* --------- $fee --------- */
  if (cmd === "fee") {
    if (!isStaff(member)) return message.reply("You don't have permission to post fee panel.");
    
    const embed = new EmbedBuilder()
      .setColor(0x5865F2)
      .setTitle("Middleman Service Fee")
      .setDescription(
        "Thank you for using **Sammy MM™ | SAB Market**\n\n" +
        "Your items are currently being **held** for the time being. To proceed with the trade, please make the necessary **donation** that the MM deserves.\n\n" +
        "Please be patient while a **MM** will list a price!.\n\n" +
        "Discuss with your trader about how you would want to **pay** the fee.\n\n" +
        "Users are able to **split** the fee or manage to pay the full **fee** if possible. *(Once clicked, u can't redo!)*"
      );

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("fee_buyer").setLabel("Buyer").setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId("fee_seller").setLabel("Seller").setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId("fee_split").setLabel("Split Fee").setStyle(ButtonStyle.Secondary)
    );

    const banner = getAttachment("mm_banner.webp");
    if (banner) {
      embed.setImage("attachment://mm_banner.webp");
      await message.channel.send({ embeds: [embed], files: [banner], components: [row] });
    } else {
      await message.channel.send({ embeds: [embed], components: [row] });
    }
    return;
  }

  /* --------- $mminfo --------- */
  if (cmd === "mminfo") {
    if (!isStaff(member)) return message.reply("You don't have permission.");
    
    // Main explanation embed
    const mainEmbed = new EmbedBuilder()
      .setColor(0x5865F2)
      .setTitle("Middleman Info & Explanation")
      .setDescription(
        "Middleman (MM) is a trusted person with many vouches who helps transactions go smoothly without scams.\n\n" +
        "**Example: One trader is giving $20 for a Garama**\n\n" +
        "1) The seller gives the middleman (MM) the Garama on a private server.\n\n" +
        "2) The MM holds the Garama safely and confirms both sides are ready.\n\n" +
        "3) The buyer sends $20 directly to the seller.\n\n" +
        "4) Once the seller confirms payment, they notify the MM.\n\n" +
        "5) The MM releases the Garama to the buyer, completing the trade."
      );

    // Get the diagram image
    const diagram = getAttachment("mminfo.webp");
    if (diagram) {
      mainEmbed.setImage("attachment://mminfo.webp");
      await message.channel.send({ embeds: [mainEmbed], files: [diagram] });
    } else {
      await message.channel.send({ embeds: [mainEmbed] });
    }

    // Understanding check embed with buttons
    const checkEmbed = new EmbedBuilder()
      .setColor(0x2F3136)
      .setTitle("Understanding Check")
      .setDescription("If you understand what a Middleman (MM) is, please click Yes.\nIf not, click No and let us know how we can assist you further.");

    const buttonRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("mm_understand_yes").setLabel("Yes").setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId("mm_understand_no").setLabel("No").setStyle(ButtonStyle.Danger)
    );

    await message.channel.send({ embeds: [checkEmbed], components: [buttonRow] });
    return;
  }

  /* --------- Ticket Controls --------- */
  if (["claim","unclaim","close","transfer"].includes(cmd)) {
    const t = tickets[message.channel.id];
    if (!t) return message.reply("This command only works in a ticket channel created by the panel.");

    if (cmd === "claim") {
      if (!isHelper(member)) return message.reply("You don't have permission to claim.");
      t.claimedBy = message.author.id;
      writeJSON(TICKET_DB, tickets);
      return message.channel.send(`Ticket claimed by <@${message.author.id}>`);
    }

    if (cmd === "unclaim") {
      if (!isHelper(member)) return message.reply("You don't have permission to unclaim.");
      t.claimedBy = null;
      writeJSON(TICKET_DB, tickets);
      return message.channel.send(`Ticket unclaimed.`);
    }

    if (cmd === "close") {
      if (!(isHelper(member) || message.author.id === t.owner)) return message.reply("You don't have permission to close.");
      delete tickets[message.channel.id];
      writeJSON(TICKET_DB, tickets);
      await message.channel.send("Ticket will be closed.");
      return message.channel.delete().catch(()=>null);
    }

    if (cmd === "transfer") {
      if (!isHelper(member)) return message.reply("You don't have permission to transfer.");
      const mention = args[0];
      const id = mentionToId(mention);
      if (!id) return message.reply("Provide a user mention to transfer to: `$transfer @user`");
      t.claimedBy = id;
      writeJSON(TICKET_DB, tickets);
      return message.channel.send(`Ticket transferred to <@${id}>`);
    }
  }

  /* --------- $confirm --------- */
  if (cmd === "confirm") {
    const t = tickets[message.channel.id];
    if (!t) return message.reply("Use inside a ticket channel.");
    return message.channel.send(`<@${message.author.id}> has confirmed the trade ✅`);
  }

  /* --------- $add / $remove --------- */
  if (cmd === "add" || cmd === "remove") {
    const t = tickets[message.channel.id];
    if (!t) return message.reply("Use inside a ticket channel created by the panel.");
    if (!(isHelper(member) || message.author.id === t.owner)) return message.reply("You don't have permission to manage users in this ticket.");

    const mention = args[0];
    const id = mentionToId(mention);
    if (!id) return message.reply("Mention a user: `$add @user` or `$remove @user`");

    const channel = message.channel;
    if (cmd === "add") {
      await channel.permissionOverwrites.edit(id, { ViewChannel: true, SendMessages: true }).catch(()=>null);
      return message.channel.send(`Added <@${id}> to the ticket.`);
    } else {
      await channel.permissionOverwrites.edit(id, { ViewChannel: false }).catch(()=>null);
      return message.channel.send(`Removed <@${id}> from the ticket.`);
    }
  }

  /* --------- Profit Commands --------- */
  if (cmd === "search") {
    if (!isHelper(member)) return message.reply("You don't have permission.");
    const mention = args[0] || message.mentions.users.first()?.id;
    if (!mention) return message.reply("Provide a user: `$search @user`");
    const id = mentionToId(mention) || mention;
    const prof = profits[id] || { profit: 0 };
    return message.channel.send(`<@${id}> profit summary: **${prof.profit || 0}**`);
  }

  if (cmd === "tprofit") {
    if (!isHelper(member)) return message.reply("You don't have permission.");
    const mention = args[0];
    const id = mentionToId(mention);
    const amount = Number(args[1]);
    if (!id || isNaN(amount)) return message.reply("Usage: `$tprofit @user amount`");
    profits[id] = profits[id] || { profit: 0 };
    profits[id].profit = amount;
    writeJSON(PROFIT_DB, profits);
    return message.channel.send(`Set <@${id}>'s profit to ${amount}`);
  }

  if (cmd === "addprofit") {
    if (!isHelper(member)) return message.reply("You don't have permission.");
    const mention = args[0];
    const id = mentionToId(mention);
    const amount = Number(args[1]);
    if (!id || isNaN(amount)) return message.reply("Usage: `$addprofit @user amount`");
    profits[id] = profits[id] || { profit: 0 };
    profits[id].profit = (profits[id].profit || 0) + amount;
    writeJSON(PROFIT_DB, profits);
    return message.channel.send(`Added ${amount} to <@${id}>'s profit. New total: ${profits[id].profit}`);
  }

  if (cmd === "reset") {
    if (!isHelper(member)) return message.reply("You don't have permission.");
    const mention = args[0];
    const id = mentionToId(mention);
    if (!id) return message.reply("Usage: `$reset @user`");
    delete profits[id];
    writeJSON(PROFIT_DB, profits);
    return message.channel.send(`<@${id}>'s profile reset.`);
  }

  /* --------- $add / $remove --------- */
  if (cmd === "add") {
    if (!isStaff(member)) return message.reply("You don't have permission.");
    const userInput = args[0];
    const id = mentionToId(userInput) || (isValidSnowflake(userInput) ? userInput : null);
    if (!id) return message.reply("Usage: `$add @user` or `$add user_id`");
    
    const whitelist = readJSON(WHITELIST_DB);
    if (whitelist[id]) return message.reply(`<@${id}> is already authorized.`);
    
    whitelist[id] = { addedAt: Date.now(), addedBy: message.author.id };
    writeJSON(WHITELIST_DB, whitelist);
    return message.channel.send(`✅ <@${id}> has been added to the authorized list.`);
  }

  if (cmd === "remove") {
    if (!isStaff(member)) return message.reply("You don't have permission.");
    const userInput = args[0];
    const id = mentionToId(userInput) || (isValidSnowflake(userInput) ? userInput : null);
    if (!id) return message.reply("Usage: `$remove @user` or `$remove user_id`");
    
    const whitelist = readJSON(WHITELIST_DB);
    if (!whitelist[id]) return message.reply(`<@${id}> is not on the authorized list.`);
    
    delete whitelist[id];
    writeJSON(WHITELIST_DB, whitelist);
    return message.channel.send(`❌ <@${id}> has been removed from the authorized list.`);
  }

  /* --------- $purge --------- */
  if (cmd === "purge") {
    if (!isStaff(member)) return message.reply("You don't have permission to purge messages.");
    
    const amount = Number(args[0]);
    if (!amount || isNaN(amount) || amount < 1 || amount > 100) {
      return message.reply("Usage: `$purge <number>` (1-100 messages)");
    }
    
    try {
      const messages = await message.channel.messages.fetch({ limit: amount + 1 });
      await message.channel.bulkDelete(messages);
      const confirm = await message.channel.send(`✅ Deleted ${amount} messages.`);
      setTimeout(() => confirm.delete().catch(() => null), 3000);
    } catch (err) {
      message.reply(`Error deleting messages: ${err.message}`);
    }
    return;
  }

  /* --------- $help --------- */
  if (cmd === "help") {
    const h = [
      `**MM Bot Commands** (prefix: ${CONFIG.PREFIX})`,
      "`$panel` - post ticket panel (staff)",
      "`$hit` - recruit panel (staff)",
      "`$claim $unclaim $transfer @user $close` - ticket controls",
      "`$fee` - fee buttons (staff)",
      "`$confirm` - confirm trade",
      "`$questions` - trade questions (staff)",
      "`$howto` - how to get items (staff)",
      "`$mminfo` - show MM info image (staff)",
      "`$add @user / $remove @user` - manage users inside ticket",
      "`$purge <number>` - delete 1-100 messages (staff)",
      "",
      "Helpers: `$search @user`, `$tprofit @user amount`, `$addprofit @user amount`, `$reset @user`"
    ].join("\n");
    return message.channel.send(h);
  }
});

/* ---------- Ready ---------- */
client.once("ready", () => {
  console.log(`✅ Logged in as ${client.user.tag}`);
});

// Error handling - prevent crashes
client.on("error", (error) => {
  console.error("[ERROR] Discord client error:", error.message);
});

client.on("shardError", (error) => {
  console.error("[SHARD ERROR]", error.message);
});

process.on("uncaughtException", (error) => {
  console.error("[UNCAUGHT EXCEPTION]", error.message);
});

process.on("unhandledRejection", (reason, promise) => {
  console.error("[UNHANDLED REJECTION]", reason);
});

client.login(CONFIG.TOKEN).catch(err => {
  console.error("[LOGIN ERROR]", err.message);
  setTimeout(() => client.login(CONFIG.TOKEN), 5000);
});
