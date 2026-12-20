// Recorded assistant responses in the proxy's neutral shape (apps/proxy/README.md), authored by hand on 2026-11-02 for
// the synthetic fixture household. A TypeScript module rather than JSON so vitest and Playwright load it the same way.

export const RECORDINGS: Record<string, unknown> = {
  "authored": "by hand from the proxy's neutral response shape (apps/proxy/README.md), 2026-11-02; synthetic household only",
  "cards": {
    "extraction": {
      "message": {
        "role": "assistant",
        "content": [
          {
            "type": "text",
            "text": "Five facts there. Let me put them on cards."
          },
          {
            "type": "tool_use",
            "id": "toolu_ages",
            "name": "plan.propose",
            "input": {
              "title": "Ages 56 and 54 (born 1970 and 1972)",
              "quote": "We're 56 and 54",
              "changes": [
                {
                  "path": "household.people[0].birth",
                  "label": "person-1 birth",
                  "value": {
                    "year": 1970,
                    "month": 1
                  }
                },
                {
                  "path": "household.people[1].birth",
                  "label": "person-2 birth",
                  "value": {
                    "year": 1972,
                    "month": 1
                  }
                }
              ]
            }
          },
          {
            "type": "tool_use",
            "id": "toolu_retire",
            "name": "plan.propose",
            "input": {
              "title": "Both retire June 2030",
              "quote": "retiring June 2030",
              "changes": [
                {
                  "path": "household.people[0].retirement",
                  "label": "person-1 retirement",
                  "value": {
                    "year": 2030,
                    "month": 6
                  }
                },
                {
                  "path": "household.people[1].retirement",
                  "label": "person-2 retirement",
                  "value": {
                    "year": 2030,
                    "month": 6
                  }
                }
              ]
            }
          },
          {
            "type": "tool_use",
            "id": "toolu_home",
            "name": "plan.propose",
            "input": {
              "title": "Home in San Mateo (priced from the Bay Area pack)",
              "quote": "we own in San Mateo",
              "changes": [
                {
                  "path": "household.homeLocationId",
                  "label": "home location",
                  "value": "us/ca/sf-bay-area"
                }
              ]
            }
          },
          {
            "type": "tool_use",
            "id": "toolu_balance",
            "name": "plan.propose",
            "input": {
              "title": "Mortgage balance $380,000",
              "quote": "$380k left",
              "changes": [
                {
                  "path": "realEstate[0].mortgage.balance",
                  "label": "mortgage balance",
                  "value": 380000
                }
              ]
            }
          },
          {
            "type": "tool_use",
            "id": "toolu_rate",
            "name": "plan.propose",
            "input": {
              "title": "Mortgage rate 2.75%",
              "quote": "at 2.75%",
              "changes": [
                {
                  "path": "realEstate[0].mortgage.ratePct",
                  "label": "mortgage rate",
                  "value": 2.75
                }
              ]
            }
          }
        ],
        "opaque": "opaque-state-1"
      },
      "stopReason": "tool_use",
      "usage": {
        "inputTokens": 900,
        "outputTokens": 420
      },
      "model": "small-fixture"
    },
    "extractionDone": {
      "message": {
        "role": "assistant",
        "content": [
          {
            "type": "text",
            "text": "I have five cards for you: your ages, the June 2030 retirement, the San Mateo home priced from the Bay Area pack, and the mortgage balance and rate. Accept the ones that are right."
          }
        ]
      },
      "stopReason": "end",
      "usage": {
        "inputTokens": 1400,
        "outputTokens": 60
      },
      "model": "small-fixture"
    }
  },
  "relocation": {
    "extraction": {
      "message": {
        "role": "assistant",
        "content": [
          {
            "type": "tool_use",
            "id": "toolu_reloc",
            "name": "plan.propose",
            "input": {
              "title": "Move to Nevada in January 2030",
              "quote": "we move to Nevada in 2030",
              "impact": "high",
              "changes": [
                {
                  "path": "household.relocations[0]",
                  "label": "relocation",
                  "value": {
                    "id": "reloc-nv",
                    "when": {
                      "year": 2030,
                      "month": 1
                    },
                    "homeLocationId": "us/nv",
                    "taxResidence": "us-nv",
                    "label": "move to Nevada"
                  }
                }
              ]
            }
          }
        ]
      },
      "stopReason": "tool_use",
      "usage": {
        "inputTokens": 800,
        "outputTokens": 120
      },
      "model": "small-fixture"
    },
    "extractionDone": {
      "message": {
        "role": "assistant",
        "content": [
          {
            "type": "text",
            "text": "One card: the move to Nevada in January 2030, with the tax residence following it."
          }
        ]
      },
      "stopReason": "end",
      "usage": {
        "inputTokens": 1000,
        "outputTokens": 40
      },
      "model": "small-fixture"
    }
  },
  "decision": {
    "extraction": {
      "message": {
        "role": "assistant",
        "content": [
          {
            "type": "tool_use",
            "id": "toolu_decide",
            "name": "memory.remember",
            "input": {
              "kind": "decision",
              "decisionKind": "money",
              "text": "We do not sell the condo",
              "quote": "we decided not to sell the condo"
            }
          }
        ]
      },
      "stopReason": "tool_use",
      "usage": {
        "inputTokens": 700,
        "outputTokens": 60
      },
      "model": "small-fixture"
    },
    "extractionDone": {
      "message": {
        "role": "assistant",
        "content": [
          {
            "type": "text",
            "text": "Noted as a decision card: the condo stays. Accept it and I will never raise selling it."
          }
        ]
      },
      "stopReason": "end",
      "usage": {
        "inputTokens": 800,
        "outputTokens": 30
      },
      "model": "small-fixture"
    }
  },
  "handoff": {
    "small": {
      "message": {
        "role": "assistant",
        "content": [
          {
            "type": "tool_use",
            "id": "toolu_handoff",
            "name": "conversation.handoff",
            "input": {
              "reason": "why"
            }
          }
        ]
      },
      "stopReason": "tool_use",
      "usage": {
        "inputTokens": 600,
        "outputTokens": 20
      },
      "model": "small-fixture"
    },
    "strongRuns": {
      "message": {
        "role": "assistant",
        "content": [
          {
            "type": "tool_use",
            "id": "toolu_run",
            "name": "projection.run",
            "input": {}
          }
        ]
      },
      "stopReason": "tool_use",
      "usage": {
        "inputTokens": 2000,
        "outputTokens": 30
      },
      "model": "strong-fixture"
    }
  },
  "money": {
    "format": {
      "message": {
        "role": "assistant",
        "content": [
          {
            "type": "tool_use",
            "id": "toolu_money",
            "name": "format.money",
            "input": {
              "today": 16600000,
              "future": 54000000,
              "futureYear": 2069
            }
          }
        ]
      },
      "stopReason": "tool_use",
      "usage": {
        "inputTokens": 500,
        "outputTokens": 30
      },
      "model": "strong-fixture"
    },
    "reply": {
      "message": {
        "role": "assistant",
        "content": [
          {
            "type": "text",
            "text": "Net worth at longevity comes to {{money:16600000,54000000,2069}} under the expected band."
          }
        ]
      },
      "stopReason": "end",
      "usage": {
        "inputTokens": 600,
        "outputTokens": 30
      },
      "model": "strong-fixture"
    }
  },
  "interview": {
    "start": {
      "message": {
        "role": "assistant",
        "content": [
          {
            "type": "text",
            "text": "A few questions about the care you use."
          },
          {
            "type": "tool_use",
            "id": "toolu_iv",
            "name": "interview.start",
            "input": {
              "estimatorId": "healthcare-utilisation"
            }
          }
        ]
      },
      "stopReason": "tool_use",
      "usage": {
        "inputTokens": 900,
        "outputTokens": 40
      },
      "model": "strong-fixture"
    },
    "started": {
      "message": {
        "role": "assistant",
        "content": [
          {
            "type": "text",
            "text": "The questions are in the form beside this message; pick what fits."
          }
        ]
      },
      "stopReason": "end",
      "usage": {
        "inputTokens": 1200,
        "outputTokens": 30
      },
      "model": "strong-fixture"
    }
  }
};
